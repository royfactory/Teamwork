import { randomUUID } from 'node:crypto';
import {
  createSearchProvider,
  SearchCursorError,
  SearchTimeoutError,
  type SearchProvider,
} from '@weave/providers';
import { formatSyncCursors, LIMITS, type SyncResponse, type SyncWorkspace } from '@weave/shared';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SEARCH } from '../../src/common/infra/tokens.js';
import {
  client,
  connectWs,
  doc,
  login,
  resetWriteLimits,
  startHarness,
  type Harness,
  type Session,
} from './harness.js';

// 설계서 점검(00 §3.3) C1 SearchProvider 분리, C2 GET /sync 폴백 회귀 테스트

let h: Harness;
let alice: Session;
let bob: Session;
let dan: Session;
let wid: string;

beforeAll(async () => {
  h = await startHarness();
  [alice, bob, dan] = await Promise.all([login(h, 'alice'), login(h, 'bob'), login(h, 'dan')]);
  wid = ((await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>).find(
    (w) => w.slug === 'sae-a',
  )!.id;
});
afterAll(async () => h?.close());
beforeEach(async () => {
  if (h) await resetWriteLimits(h);
});

const W = (p: string) => `/workspaces/${wid}${p}`;
const channel = async (s: Session, name: string, type: 'public' | 'private', memberIds: string[]) =>
  (await s.api('POST', W('/channels'), { name, type, memberIds })).body as { id: string };
const send = async (s: Session, cid: string, text: string) => {
  await h.conn.redis.del(`rl:msg:${s.userId}`);
  const r = await s.api('POST', W(`/channels/${cid}/messages`), {
    clientMsgId: uuidv7(),
    contentJson: doc(text),
  });
  if (r.status !== 201) throw new Error(`send ${r.status}`);
  return r.body as { id: string; seq: number };
};
const cursorOf = async (s: Session) =>
  (await s.api('GET', W('/bootstrap'))).body.eventSeq as number;
const sync = (s: Session, cursors: Record<string, number>) =>
  s.api('GET', `/sync?cursors=${formatSyncCursors(cursors)}`);
const mine = (body: SyncResponse) =>
  body.workspaces.find((w) => w.wid === wid) as Omit<SyncWorkspace, 'events'> & {
    events: Array<{ t: 'event'; wid: string; seq: number; type: string; data: any }>;
  };
const texts = (events: Array<{ type: string; data: any }>) =>
  events.filter((e) => e.type === 'message.created').map((e) => e.data.message.contentText);

/** 이 테스트가 다른 워크스페이스·권한으로 검색 범위를 넘지 않는지 보려고 provider를 직접 부른다 */
const query = (userId: string, needles: string[], workspaceId = wid) => ({
  workspaceId,
  access: { userId },
  needles,
  timezone: 'Asia/Seoul',
});

describe('C1 SearchProvider (postgres + pg_bigm) 뒤의 메시지 검색', () => {
  let provider: SearchProvider;
  let pub: string;
  let priv: string;
  beforeAll(async () => {
    provider = h.app.get(SEARCH);
    pub = (await channel(alice, 'c1-search-pub', 'public', [])).id;
    priv = (await channel(alice, 'c1-search-priv', 'private', [bob.userId])).id;
    await send(alice, pub, '공개 분리검사 문장');
    await send(alice, priv, '비공개 분리검사 문장');
  });

  it('SRCH-06 ADM-03 provider는 access 범위(공개 + 내가 활성 멤버) 밖 메시지 ID를 돌려주지 않는다', async () => {
    expect(provider.driver).toBe('postgres');
    const page = { sort: 'recent' as const, limit: 20 };
    expect((await provider.searchMessages(query(bob.userId, ['분리검사']), page)).ids).toHaveLength(
      2,
    );
    expect((await provider.searchMessages(query(dan.userId, ['분리검사']), page)).ids).toHaveLength(
      1,
    );
    // 다른 워크스페이스 ID로는 아무것도 나오지 않는다 (workspaceId 필수 범위)
    expect(
      (await provider.searchMessages(query(bob.userId, ['분리검사'], randomUUID()), page)).ids,
    ).toEqual([]);
    // 내보내지면 바로 빠진다 (검색할 때 현재 멤버십)
    await alice.api('DELETE', W(`/channels/${priv}/members/${bob.userId}`));
    expect((await provider.searchMessages(query(bob.userId, ['분리검사']), page)).ids).toHaveLength(
      1,
    );
  });

  it('SRCH-01 provider 커서는 이어서 받을 수 있고, 위조 커서는 SearchCursorError → API 400', async () => {
    const first = await provider.searchMessages(query(alice.userId, ['분리검사']), {
      sort: 'recent',
      limit: 1,
    });
    expect(first.ids).toHaveLength(1);
    expect(first.nextCursor).toBeTruthy();
    const second = await provider.searchMessages(query(alice.userId, ['분리검사']), {
      sort: 'recent',
      limit: 1,
      cursor: first.nextCursor!,
    });
    expect(second.ids).toHaveLength(1);
    expect(second.ids[0]).not.toBe(first.ids[0]);
    await expect(
      provider.searchMessages(query(alice.userId, ['분리검사']), {
        sort: 'recent',
        limit: 1,
        cursor: '%%%not-base64',
      }),
    ).rejects.toBeInstanceOf(SearchCursorError);
    const r = await alice.api('GET', W('/search/messages?q=분리검사&sort=recent&cursor=%25%25'));
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('SRCH-01 디코딩은 되지만 모양이 틀린 커서(at·id·offset)는 SearchCursorError → API 400 (500이 아니다)', async () => {
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const recent = [
      { at: 'x', id: 'y' },
      { at: '2026-13-40 00:00:00+00', id: randomUUID() },
      { at: '2026-12-09 02:41:16.123456+00', id: 'not-a-uuid' },
      { at: 1, id: randomUUID() },
      [1, 2],
      'just a string',
    ];
    for (const c of recent) {
      await expect(
        provider.searchMessages(query(alice.userId, ['분리검사']), {
          sort: 'recent',
          limit: 5,
          cursor: b64(c),
        }),
      ).rejects.toBeInstanceOf(SearchCursorError);
      const r = await alice.api(
        'GET',
        W(`/search/messages?q=${encodeURIComponent('분리검사')}&sort=recent&cursor=${b64(c)}`),
      );
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('VALIDATION_FAILED');
    }
    for (const c of [{ offset: -1 }, { offset: 1.5 }, { offset: 1001 }, { offset: '20' }, {}]) {
      const r = await alice.api(
        'GET',
        W(`/search/messages?q=${encodeURIComponent('분리검사')}&sort=relevance&cursor=${b64(c)}`),
      );
      expect(r.status).toBe(400);
    }
    // 정상 커서(서버가 만든 값)는 그대로 통과한다
    const first = await provider.searchMessages(query(alice.userId, ['분리검사']), {
      sort: 'relevance',
      limit: 1,
    });
    expect(
      (
        await provider.searchMessages(query(alice.userId, ['분리검사']), {
          sort: 'relevance',
          limit: 1,
          cursor: first.nextCursor!,
        })
      ).ids,
    ).toHaveLength(1);
  });

  it('SRCH-01 statement_timeout을 넘긴 검색은 SearchTimeoutError (API는 503 SERVICE_UNAVAILABLE)', async () => {
    const short = createSearchProvider({ driver: 'postgres', pool: h.conn.pool, timeoutMs: 200 });
    const locker = await h.conn.pool.connect();
    try {
      // 테이블 잠금으로 검색을 붙잡아 둔다 (statement_timeout은 잠금 대기도 끊는다)
      await locker.query('BEGIN');
      await locker.query('LOCK TABLE messages IN ACCESS EXCLUSIVE MODE');
      await expect(
        short.searchMessages(query(alice.userId, ['분리검사']), { sort: 'recent', limit: 5 }),
      ).rejects.toBeInstanceOf(SearchTimeoutError);
      const started = Date.now();
      const r = await alice.api('GET', W('/search/messages?q=분리검사'));
      expect(r.status).toBe(503);
      expect(r.body.error.code).toBe('SERVICE_UNAVAILABLE');
      expect(Date.now() - started).toBeLessThan(6_000); // 3초에서 끊긴다
    } finally {
      await locker.query('ROLLBACK');
      locker.release();
    }
  });
});

describe('C2 GET /sync?cursors= (RT-03 WebSocket 폴백)', () => {
  it('RT-03 GET /sync는 커서 이후 이벤트를 WS 재전송과 같은 seq·같은 권한 필터로 준다', async () => {
    const pub = (await channel(alice, 'c2-sync-pub', 'public', [bob.userId])).id;
    const priv = (await channel(alice, 'c2-sync-priv', 'private', [dan.userId])).id;
    const cursor = await cursorOf(bob);
    await send(alice, pub, '동기화 공개 1');
    await send(alice, priv, '동기화 비공개');
    await send(alice, pub, '동기화 공개 2');

    const r = await sync(bob, { [wid]: cursor });
    expect(r.status).toBe(200);
    const ws = mine(r.body);
    expect(ws.resyncRequired).toBe(false);
    expect(ws.hasMore).toBe(false);
    expect(texts(ws.events)).toEqual(['동기화 공개 1', '동기화 공개 2']);
    expect(ws.events.every((e) => e.t === 'event' && e.wid === wid)).toBe(true);
    const seqs = ws.events.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));

    // 같은 커서로 WS 재전송을 받으면 같은 이벤트가 같은 순서로 온다
    const conn = await connectWs(h, bob, { [wid]: cursor });
    expect(
      conn
        .events()
        .filter((e) => e.seq <= ws.cursor)
        .map((e) => e.seq),
    ).toEqual(seqs);
    conn.close();

    // 받은 cursor로 다시 부르면 새 이벤트가 없다 (멱등)
    const again = mine((await sync(bob, { [wid]: ws.cursor })).body);
    expect(again.events).toEqual([]);
    expect(again.cursor).toBe(ws.cursor);
  });

  it('RT-03 GET /sync 끊긴 동안 내가 나간 채널은 member_left까지만 오고 그 뒤 채널 이벤트는 오지 않는다', async () => {
    const c = (await channel(alice, 'c2-sync-left', 'public', [bob.userId])).id;
    const cursor = await cursorOf(bob);
    expect((await bob.api('DELETE', W(`/channels/${c}/members/${bob.userId}`))).status).toBe(204);
    await send(alice, c, '나간 뒤 동기화');
    const ws = mine((await sync(bob, { [wid]: cursor })).body);
    const left = ws.events.find((e) => e.type === 'channel.member_left' && e.data.channel.id === c);
    expect(left?.data.userIds).toContain(bob.userId);
    expect(texts(ws.events)).not.toContain('나간 뒤 동기화');
  });

  it('RT-03 GET /sync 따라잡을 이벤트가 많으면 500건씩 hasMore로 나눠 빠짐없이 준다', async () => {
    const N = 1_200;
    const { rows } = await h.conn.pool.query(
      `UPDATE workspace_event_counters SET last_seq = last_seq + $2 WHERE workspace_id = $1 RETURNING last_seq`,
      [wid, N],
    );
    const last = Number(rows[0].last_seq);
    const first = last - N + 1;
    await h.conn.pool.query(
      `INSERT INTO events (workspace_id, seq, created_at, type, audience_kind, audience_id, payload, published_at)
       SELECT $1, s, now(), 'user.updated', 'workspace', NULL, jsonb_build_object('n', s), now()
         FROM generate_series($2::bigint, $3::bigint) s`,
      [wid, first, last],
    );
    let cursor = first - 1;
    const got: number[] = [];
    let calls = 0;
    for (;;) {
      const ws = mine((await sync(dan, { [wid]: cursor })).body);
      calls += 1;
      expect(ws.events.length).toBeLessThanOrEqual(500);
      got.push(...ws.events.map((e) => e.seq));
      cursor = ws.cursor;
      if (!ws.hasMore) break;
    }
    // Worker가 그 사이 낸 이벤트가 뒤에 붙을 수 있다
    expect(calls).toBeGreaterThanOrEqual(3);
    expect(got.filter((s) => s <= last)).toEqual(Array.from({ length: N }, (_, i) => first + i));
    expect(cursor).toBeGreaterThanOrEqual(last);
  });

  it('RT-03 GET /sync 응답 크기는 syncResponseMaxBytes를 넘지 않게 나눠 주고(hasMore) 빠짐없이 이어 받는다', async () => {
    const N = 30;
    const PAD = 100_000; // 이벤트 하나 약 100KB → 1MB 응답 약 3번
    const { rows } = await h.conn.pool.query(
      `UPDATE workspace_event_counters SET last_seq = last_seq + $2 WHERE workspace_id = $1 RETURNING last_seq`,
      [wid, N],
    );
    const last = Number(rows[0].last_seq);
    const first = last - N + 1;
    await h.conn.pool.query(
      `INSERT INTO events (workspace_id, seq, created_at, type, audience_kind, audience_id, payload, published_at)
       SELECT $1, s, now(), 'user.updated', 'workspace', NULL, jsonb_build_object('pad', repeat('x', $4::int)), now()
         FROM generate_series($2::bigint, $3::bigint) s`,
      [wid, first, last, PAD],
    );
    let cursor = first - 1;
    const got: number[] = [];
    let calls = 0;
    for (;;) {
      const r = await sync(dan, { [wid]: cursor });
      calls += 1;
      const ws = mine(r.body);
      const bytes = ws.events.reduce((n, e) => n + Buffer.byteLength(JSON.stringify(e)), 0);
      expect(bytes).toBeLessThanOrEqual(LIMITS.syncResponseMaxBytes);
      expect(ws.events.length).toBeGreaterThan(0);
      got.push(...ws.events.map((e) => e.seq));
      cursor = ws.cursor;
      if (!ws.hasMore) break;
    }
    expect(calls).toBeGreaterThanOrEqual(3);
    expect(got.filter((s) => s <= last)).toEqual(Array.from({ length: N }, (_, i) => first + i));
  });

  it('RT-03 GET /sync 커서 없는 워크스페이스는 현재 위치만, 멤버가 아닌 워크스페이스 커서는 무시, 형식 오류 400, 인증 없으면 401', async () => {
    const now = await cursorOf(bob);
    const r = await bob.api('GET', '/sync');
    expect(r.status).toBe(200);
    expect(mine(r.body)).toEqual({
      wid,
      events: [],
      cursor: now,
      hasMore: false,
      resyncRequired: false,
    });
    const stranger = randomUUID();
    const r2 = await sync(bob, { [wid]: now, [stranger]: 0 });
    expect(r2.body.workspaces.some((w: { wid: string }) => w.wid === stranger)).toBe(false);
    expect((await bob.api('GET', '/sync?cursors=nope')).status).toBe(400);
    expect((await client(h)('GET', `/sync?cursors=${wid}:0`)).status).toBe(401);
  });

  it('RT-03 GET /sync 커서가 보관 기간 밖이면 resyncRequired (cursor는 현재 위치)', async () => {
    await h.conn.pool.query(`DELETE FROM events WHERE workspace_id = $1 AND seq <= 2`, [wid]);
    const now = await cursorOf(bob);
    const ws = mine((await sync(bob, { [wid]: 0 })).body);
    expect(ws).toMatchObject({ events: [], resyncRequired: true, hasMore: false, cursor: now });
  });
});
