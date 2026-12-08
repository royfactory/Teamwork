import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { uuidv7 } from 'uuidv7';
import WebSocket from 'ws';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  connectWs,
  doc,
  login,
  ORIGIN,
  resetWriteLimits,
  sleep,
  startHarness,
  type Harness,
  type Session,
} from '../integration/harness.js';
import { Publisher } from '../../src/realtime/publisher/publisher.js';
import { Gateway } from '../../src/realtime/gateway/gateway.js';
import { createLogger } from '../../src/common/infra/logger.js';

let h: Harness;
let alice: Session;
let bob: Session;
let carol: Session;
let wid: string;

beforeAll(async () => {
  h = await startHarness();
  [alice, bob, carol] = await Promise.all([login(h, 'alice'), login(h, 'bob'), login(h, 'carol')]);
  wid = ((await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>).find(
    (w) => w.slug === 'sae-a',
  )!.id;
});
afterAll(async () => h?.close());
beforeEach(async () => {
  if (h) await resetWriteLimits(h);
});

const W = (p: string) => `/workspaces/${wid}${p}`;
const cursorOf = async (s: Session) => ({
  [wid]: (await s.api('GET', W('/bootstrap'))).body.eventSeq as number,
});
const send = async (s: Session, cid: string, text: string) => {
  await h.conn.redis.del(`rl:msg:${s.userId}`);
  const r = await s.api('POST', W(`/channels/${cid}/messages`), {
    clientMsgId: uuidv7(),
    contentJson: doc(text),
  });
  if (r.status !== 201) throw new Error(`send ${r.status}`);
  return r.body as { id: string; seq: number };
};
const channel = async (
  s: Session,
  name: string,
  type: 'public' | 'private',
  memberIds: string[] = [],
) => (await s.api('POST', W('/channels'), { name, type, memberIds })).body as { id: string };
const isMsg = (text: string) => (f: any) =>
  f.t === 'event' && f.type === 'message.created' && f.data.message.contentText === text;

describe('04 §7.1 연결', () => {
  it('티켓 없이, 또는 한 번 쓴 티켓으로는 연결할 수 없다 (401)', async () => {
    const status = (url: string) =>
      new Promise<number>((resolve) => {
        const ws = new WebSocket(url, { headers: { origin: ORIGIN } });
        ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
        ws.on('open', () => resolve(101));
      });
    expect(await status(h.gatewayUrl)).toBe(401);
    const t = (await alice.api('POST', '/realtime/ticket')).body.ticket;
    const first = await connectWs(h, alice); // 다른 티켓
    first.close();
    const ws = new WebSocket(`${h.gatewayUrl}?ticket=${t}`, { headers: { origin: ORIGIN } });
    await new Promise((r) => ws.once('open', r));
    ws.close();
    expect(await status(`${h.gatewayUrl}?ticket=${t}`)).toBe(401);
  });

  it('허용하지 않은 Origin은 거절한다 (403)', async () => {
    const t = (await alice.api('POST', '/realtime/ticket')).body.ticket;
    const code = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${h.gatewayUrl}?ticket=${t}`, {
        headers: { origin: 'https://evil.example' },
      });
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('open', () => resolve(101));
    });
    expect(code).toBe(403);
  });
});

describe('RT-01 · MSG-01 실시간 전달과 권한 필터', () => {
  it('MSG-01 같은 채널 멤버에게 메시지가 실시간으로 전달된다', async () => {
    const c = await channel(alice, 'rt-basic', 'public', [bob.userId]);
    const b = await connectWs(h, bob, await cursorOf(bob));
    const started = Date.now();
    await send(alice, c.id, '실시간 안녕');
    const f = await b.waitFor(isMsg('실시간 안녕'));
    expect(f.wid).toBe(wid);
    expect(Date.now() - started).toBeLessThan(1_000);
    b.close();
  });

  it('ADM-03 비공개 채널 이벤트는 멤버가 아니면 받지 못한다', async () => {
    const c = await channel(alice, 'rt-private', 'private', [bob.userId]);
    const [b, cc] = await Promise.all([
      connectWs(h, bob, await cursorOf(bob)),
      connectWs(h, carol, await cursorOf(carol)),
    ]);
    await send(alice, c.id, '기밀 메시지');
    await b.waitFor(isMsg('기밀 메시지'));
    await sleep(300);
    expect(cc.frames.some(isMsg('기밀 메시지'))).toBe(false);
    b.close();
    cc.close();
  });

  it('이벤트는 seq 오름차순으로 도착한다', async () => {
    const c = await channel(alice, 'rt-order', 'public', [bob.userId]);
    const b = await connectWs(h, bob, await cursorOf(bob));
    for (let i = 0; i < 5; i++) await send(alice, c.id, `순서 ${i}`);
    await b.waitFor(isMsg('순서 4'));
    const seqs = b.events().map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
    b.close();
  });

  it('CH-04 새로 추가된 멤버는 member_joined부터 받고, 이후 메시지도 받는다', async () => {
    const c = await channel(alice, 'rt-join', 'private');
    const cc = await connectWs(h, carol, await cursorOf(carol));
    await alice.api('POST', W(`/channels/${c.id}/members`), { userIds: [carol.userId] });
    await cc.waitFor((f) => f.type === 'channel.member_joined' && f.data.channel.id === c.id);
    await send(alice, c.id, '환영합니다');
    await cc.waitFor(isMsg('환영합니다'));
    cc.close();
  });

  it('CH-04 나간 사람은 member_left까지 받고, 그 뒤 메시지는 받지 못한다', async () => {
    const c = await channel(alice, 'rt-leave', 'private', [carol.userId]);
    const cc = await connectWs(h, carol, await cursorOf(carol));
    await carol.api('DELETE', W(`/channels/${c.id}/members/${carol.userId}`));
    await cc.waitFor((f) => f.type === 'channel.member_left' && f.data.channel.id === c.id);
    await send(alice, c.id, '나간 뒤');
    await sleep(300);
    expect(cc.frames.some(isMsg('나간 뒤'))).toBe(false);
    cc.close();
  });

  it('NOTI-01 read_state.updated는 본인의 다른 기기에만 간다', async () => {
    const c = await channel(alice, 'rt-read', 'public', [bob.userId]);
    const m = await send(alice, c.id, '읽음 테스트');
    const bob2 = await login(h, 'bob');
    const [bDevice, a] = await Promise.all([
      connectWs(h, bob2, await cursorOf(bob2)),
      connectWs(h, alice, await cursorOf(alice)),
    ]);
    await bob.api('POST', W(`/channels/${c.id}/read`), { seq: m.seq });
    const f = await bDevice.waitFor(
      (x) => x.type === 'read_state.updated' && x.data.channelId === c.id,
    );
    expect(f.data.lastReadSeq).toBe(m.seq);
    await sleep(300);
    expect(a.frames.some((x) => x.type === 'read_state.updated' && x.data.channelId === c.id)).toBe(
      false,
    );
    bDevice.close();
    a.close();
  });

  it('NOTI-01 안 읽음으로 표시와 전체 읽음도 본인의 다른 기기에 권위 있는 값으로 간다', async () => {
    const c = await channel(alice, 'rt-unread', 'public', [bob.userId]);
    const m = await send(alice, c.id, '안 읽음 표시 테스트');
    await bob.api('POST', W(`/channels/${c.id}/read`), { seq: m.seq });
    const bob2 = await login(h, 'bob');
    const b = await connectWs(h, bob2, await cursorOf(bob2));
    await bob.api('POST', W(`/channels/${c.id}/unread`), { seq: m.seq });
    const back = await b.waitFor(
      (x) => x.type === 'read_state.updated' && x.data.channelId === c.id,
    );
    expect(back.data.lastReadSeq).toBe(m.seq - 1); // 뒤로 간 값
    await bob.api('POST', W('/read-all'));
    const fwd = await b.waitFor(
      (x) => x.type === 'read_state.updated' && x.data.channelId === c.id && x.seq > back.seq,
    );
    expect(fwd.data).toMatchObject({ lastReadSeq: m.seq, mentionCount: 0 });
    b.close();
  });

  it('CH-08 channel.prefs_updated는 본인의 다른 기기에만 간다', async () => {
    const c = await channel(alice, 'rt-prefs', 'public', [bob.userId]);
    const bob2 = await login(h, 'bob');
    const [bDevice, a] = await Promise.all([
      connectWs(h, bob2, await cursorOf(bob2)),
      connectWs(h, alice, await cursorOf(alice)),
    ]);
    await bob.api('PATCH', W(`/channels/${c.id}/me`), { muted: true, notify: 'none' });
    const f = await bDevice.waitFor(
      (x) => x.type === 'channel.prefs_updated' && x.data.channelId === c.id,
    );
    expect(f.data).toEqual({ channelId: c.id, muted: true, notify: 'none' });
    await sleep(300);
    expect(a.frames.some((x) => x.type === 'channel.prefs_updated')).toBe(false);
    bDevice.close();
    a.close();
  });

  it('CH-02 비공개로 바꾼 채널의 channel.updated는 멤버에게만 간다', async () => {
    const c = await channel(alice, 'rt-make-private', 'public', [bob.userId]);
    const [b, cr] = await Promise.all([
      connectWs(h, bob, await cursorOf(bob)),
      connectWs(h, carol, await cursorOf(carol)),
    ]);
    expect((await alice.api('POST', W(`/channels/${c.id}/make-private`))).status).toBe(200);
    const f = await b.waitFor((x) => x.type === 'channel.updated' && x.data.channel.id === c.id);
    expect(f.data.channel.type).toBe('private');
    await b.waitFor(
      (x) => x.type === 'message.created' && x.data.message.systemType === 'made_private',
    );
    await sleep(300);
    expect(
      cr.frames.some(
        (x) =>
          x.t === 'event' && (x.data.channel?.id === c.id || x.data.message?.channelId === c.id),
      ),
    ).toBe(false);
    b.close();
    cr.close();
  });

  it('AUTH-06 프로필을 바꾸면 같은 워크스페이스 멤버에게 user.updated가 간다', async () => {
    const b = await connectWs(h, bob, await cursorOf(bob));
    await carol.api('PATCH', '/me', { title: '실시간 직함' });
    const f = await b.waitFor((x) => x.type === 'user.updated' && x.data.user.id === carol.userId);
    expect(f.data.user.title).toBe('실시간 직함');
    b.close();
  });
});

describe('RT-03 재연결 · RT-02 유실 복구', () => {
  it('RT-03 끊긴 동안 생긴 이벤트를 커서로 다시 받는다', async () => {
    const c = await channel(alice, 'rt-replay', 'public', [bob.userId]);
    const cursor = await cursorOf(bob);
    await send(alice, c.id, '끊긴 동안 1');
    await send(alice, c.id, '끊긴 동안 2');
    const b = await connectWs(h, bob, cursor);
    await b.waitFor(isMsg('끊긴 동안 1'));
    await b.waitFor(isMsg('끊긴 동안 2'));
    const ready = b.frames.find((f) => f.t === 'ready');
    const lastEvent = b.events().at(-1);
    expect(b.frames.indexOf(ready)).toBeGreaterThan(b.frames.indexOf(lastEvent)); // 재전송을 끝낸 뒤 ready
    b.close();
  });

  it('RT-03 같은 커서로 두 번 연결해도 같은 이벤트를 같은 순서로 받는다 (멱등 재전송)', async () => {
    const c = await channel(alice, 'rt-replay2', 'public', [bob.userId]);
    const cursor = await cursorOf(bob);
    await send(alice, c.id, '재전송 A');
    const x = await connectWs(h, bob, cursor);
    const y = await connectWs(h, bob, cursor);
    await x.waitFor(isMsg('재전송 A'));
    await y.waitFor(isMsg('재전송 A'));
    expect(x.events().map((e) => e.seq)).toEqual(y.events().map((e) => e.seq));
    x.close();
    y.close();
  });

  it('RT-03 커서가 보관 기간 밖이면 resync_required를 보낸다', async () => {
    await h.conn.db.execute(sql`DELETE FROM events WHERE workspace_id = ${wid} AND seq <= 2`);
    const b = await connectWs(h, bob, { [wid]: 0 });
    await b.waitFor((f) => f.t === 'resync_required' && f.wid === wid);
    b.close();
  });

  it('04 §7.4 커밋 후 PUBLISH가 빠져도 Gateway가 DB에서 구멍을 메워 순서대로 보낸다', async () => {
    const c = await channel(alice, 'rt-gap', 'public', [bob.userId]);
    const b = await connectWs(h, bob, await cursorOf(bob));
    const publisher = h.app.get(Publisher);
    const original = publisher.publish.bind(publisher);
    let dropped = false;
    // 다음 PUBLISH 한 번을 일부러 빠뜨린다 (프로세스가 커밋 직후 죽은 상황)
    publisher.publish = async (events) => {
      if (!dropped) {
        dropped = true;
        return;
      }
      return original(events);
    };
    try {
      await send(alice, c.id, '빠진 메시지');
      await send(alice, c.id, '다음 메시지');
      const missing = await b.waitFor(isMsg('빠진 메시지'), 3_000);
      const next = await b.waitFor(isMsg('다음 메시지'));
      expect(missing.seq).toBeLessThan(next.seq);
      expect(b.frames.indexOf(missing)).toBeLessThan(b.frames.indexOf(next));
    } finally {
      publisher.publish = original;
      b.close();
    }
  });
});

describe('AUTH-05 세션 폐기', () => {
  it('AUTH-05 세션을 폐기하면 그 세션의 WebSocket 연결도 바로 끊긴다', async () => {
    const s = await login(h, 'dave').catch(() => login(h, 'erin'));
    const conn = await connectWs(h, s, await cursorOf(s));
    await s.api('POST', '/auth/logout');
    expect(await conn.closed).toBe(4001);
  });
});

describe('보안 검토 회귀: 게이트웨이', () => {
  it('RT-03 끊긴 동안 내가 나간 채널의 member_left도 재전송된다', async () => {
    const c = await channel(alice, 'rt-left-replay', 'public', [bob.userId]);
    const cursor = await cursorOf(bob);
    expect((await bob.api('DELETE', W(`/channels/${c.id}/members/${bob.userId}`))).status).toBe(
      204,
    );
    await send(alice, c.id, '나간 뒤 메시지');
    const b = await connectWs(h, bob, cursor);
    const f = await b.waitFor(
      (x) => x.type === 'channel.member_left' && x.data.channel.id === c.id,
    );
    expect(f.data.userIds).toContain(bob.userId);
    await b.waitFor((x) => x.t === 'ready');
    expect(b.frames.some(isMsg('나간 뒤 메시지'))).toBe(false); // 나간 뒤의 채널 이벤트는 여전히 안 간다
    b.close();
  });

  it('RT-03 재전송은 500건 단위로 나눠 읽어도 빠짐없이 순서대로 보낸다', async () => {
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
    const b = await connectWs(h, carol, { [wid]: first - 1 });
    const ready = await b.waitFor((x) => x.t === 'ready', 10_000);
    const seqs = b
      .events()
      .filter((e) => e.seq <= last)
      .map((e) => e.seq);
    expect(seqs).toEqual(Array.from({ length: N }, (_, i) => first + i));
    expect(ready.cursors[wid]).toBeGreaterThanOrEqual(last);
    b.close();
  });

  it('RT-03 한 연결에서 subscribe를 연달아 보내면 10초에 5번까지만 처리하고 나머지는 error로 거절한다', async () => {
    const c = await connectWs(h, carol, await cursorOf(carol));
    const readyBefore = c.frames.filter((f) => f.t === 'ready').length;
    for (let i = 0; i < 30; i++)
      c.ws.send(JSON.stringify({ t: 'subscribe', cursors: { [wid]: 0 } }));
    await sleep(1_500);
    // 연결 때 1번 + 추가 4번 = 10초에 5번
    expect(c.frames.filter((f) => f.t === 'ready').length - readyBefore).toBe(4);
    expect(c.frames.filter((f) => f.t === 'error' && f.code === 'RATE_LIMITED').length).toBe(26);
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
    c.close();
  });

  it('AUTH-05 티켓 발급 뒤 DB에서만 폐기된 세션은 연결 직후 재확인에서 끊긴다', async () => {
    const s = await login(h, 'grace');
    const t = await s.api('POST', '/realtime/ticket');
    await h.conn.pool.query(
      `UPDATE sessions SET revoked_at = now(), revoked_reason = 'logout' WHERE user_id = $1 AND revoked_at IS NULL`,
      [s.userId],
    );
    const ws = new WebSocket(`${h.gatewayUrl}?ticket=${t.body.ticket}`, {
      headers: { origin: ORIGIN },
    });
    const code = await new Promise<number>((r) => ws.once('close', (c) => r(c)));
    expect(code).toBe(4001);
  });

  it('AUTH-05 폐기 신호(PUBLISH) 없이 DB에서만 폐기돼도 heartbeat 주기 안에 연결이 끊긴다', async () => {
    const subscriber = new Redis(h.config.WEAVE_REDIS_URL, { maxRetriesPerRequest: null });
    const gw = new Gateway({
      db: h.conn.db,
      redis: h.conn.redis,
      subscriber,
      logger: createLogger('gateway', 'silent'),
      allowedOrigins: [ORIGIN],
      heartbeatMs: 200,
    });
    const server = createServer();
    await gw.attach(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
      const s = await login(h, 'henry');
      const c = await connectWs({ ...h, gatewayUrl: url }, s, await cursorOf(s));
      // ping에 pong으로 답해 heartbeat 끊김과 구분한다
      c.ws.on('message', (d) => {
        if (JSON.parse(d.toString()).t === 'ping') c.ws.send(JSON.stringify({ t: 'pong' }));
      });
      await sleep(500);
      expect(c.ws.readyState).toBe(WebSocket.OPEN);
      await h.conn.pool.query(
        `UPDATE sessions SET revoked_at = now(), revoked_reason = 'admin' WHERE user_id = $1 AND revoked_at IS NULL`,
        [s.userId],
      );
      const code = await Promise.race([c.closed, sleep(2_000).then(() => -1)]);
      expect(code).toBe(4001);
    } finally {
      await gw.close();
      await new Promise<void>((r) => server.close(() => r()));
      subscriber.disconnect();
    }
  });

  it('ADM-04 운영 설정(requireOrigin)에서는 Origin 헤더가 없는 연결을 거절하고, 허용된 Origin은 연결된다', async () => {
    const subscriber = new Redis(h.config.WEAVE_REDIS_URL, { maxRetriesPerRequest: null });
    const gw = new Gateway({
      db: h.conn.db,
      redis: h.conn.redis,
      subscriber,
      logger: createLogger('gateway', 'silent'),
      allowedOrigins: [ORIGIN],
      requireOrigin: true,
    });
    const server = createServer();
    await gw.attach(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
      const s = await login(h, 'jack');
      const ticket = (await s.api('POST', '/realtime/ticket')).body.ticket as string;
      const noOrigin = await new Promise<number>((resolve) => {
        const ws = new WebSocket(`${url}?ticket=${ticket}`);
        ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
        ws.on('open', () => resolve(101));
      });
      expect(noOrigin).toBe(403);
      const ok = await connectWs({ ...h, gatewayUrl: url }, s, await cursorOf(s));
      expect(ok.ws.readyState).toBe(WebSocket.OPEN);
      ok.close();
    } finally {
      await gw.close();
      await new Promise<void>((r) => server.close(() => r()));
      subscriber.disconnect();
    }
  });

  it('RT-01 업그레이드 처리 중 오류가 나면 그 연결만 503으로 끝나고 게이트웨이는 계속 동작한다', async () => {
    await h.conn.redis.set('ws-ticket:broken-ticket', '{not json', 'EX', 30);
    const ws = new WebSocket(`${h.gatewayUrl}?ticket=broken-ticket`, {
      headers: { origin: ORIGIN },
    });
    const err = await new Promise<string>((r) => ws.once('error', (e) => r(e.message)));
    expect(err).toContain('503');
    const c = await connectWs(h, carol, await cursorOf(carol));
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
    c.close();
  });
});
