// 11주차 안정화: 재연결·유실 카오스 (RT-02, RT-03, RT-05, MSG-01, NOTI-01, NOTI-04, 04 §7.4·§7.5·§8.5)
// 실제 프로세스를 죽이는 경우(SIGKILL, Redis 컨테이너 정지)는 부하 인스턴스에서 tests/load/README.md 절차로 확인한다.
// 여기서는 같은 상황을 프로세스 안에서 만든다: 게이트웨이 교체, Redis 구독 연결 끊김, 잠긴 작업 행의 백엔드 강제 종료.
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:http';
import pg from 'pg';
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
  waitForJobs,
  type Harness,
  type Session,
} from './harness.js';
import { Gateway } from '../../src/realtime/gateway/gateway.js';
import { createGatewayServer } from '../../src/roles/gateway.js';
import { createLogger } from '../../src/common/infra/logger.js';
import { createJobRunner } from '../../src/roles/worker.js';
import { Publisher } from '../../src/realtime/publisher/publisher.js';

let h: Harness;
let alice: Session;
let bob: Session;
let wid: string;
let general: string;

beforeAll(async () => {
  h = await startHarness();
  [alice, bob] = await Promise.all([login(h, 'alice'), login(h, 'bob')]);
  wid = ((await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>).find(
    (w) => w.slug === 'sae-a',
  )!.id;
  general = (await alice.api('GET', W('/bootstrap'))).body.channels.find(
    (c: { isGeneral: boolean }) => c.isGeneral,
  ).id;
});
afterAll(async () => h?.close());
beforeEach(async () => {
  if (h) await resetWriteLimits(h);
});

const W = (p: string) => `/workspaces/${wid}${p}`;
const cursorOf = async (s: Session) =>
  (await s.api('GET', W('/bootstrap'))).body.eventSeq as number;
const send = async (s: Session, cid: string, text: string, clientMsgId = uuidv7()) => {
  await h.conn.redis.del(`rl:msg:${s.userId}`);
  const r = await s.api('POST', W(`/channels/${cid}/messages`), {
    clientMsgId,
    contentJson: doc(text),
  });
  if (r.status !== 201 && r.status !== 200)
    throw new Error(`send ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as { id: string; seq: number; channelId: string };
};
const texts = (frames: any[], prefix: string) =>
  frames
    .filter((f) => f.t === 'event' && f.type === 'message.created')
    .map((f) => f.data.message.contentText as string)
    .filter((t) => t.startsWith(prefix));
const strictlyIncreasing = (xs: number[]) => xs.every((x, i) => i === 0 || x > xs[i - 1]!);

/** 원하는 주소의 게이트웨이에 붙는 클라이언트 (harness connectWs는 기본 게이트웨이만) */
async function connectTo(url: string, s: Session, cursors: Record<string, number>) {
  const t = await s.api('POST', '/realtime/ticket');
  const ws = new WebSocket(`${url}?ticket=${t.body.ticket}`, { headers: { origin: ORIGIN } });
  const frames: any[] = [];
  ws.on('message', (d) => frames.push(JSON.parse(d.toString())));
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  ws.send(JSON.stringify({ t: 'subscribe', cursors }));
  const waitFor = async (pred: (f: any) => boolean, timeoutMs = 5_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const hit = frames.find(pred);
      if (hit) return hit;
      if (Date.now() > deadline)
        throw new Error(
          `frame not received in ${timeoutMs}ms: ${frames.map((f) => f.type ?? f.t).join(',')}`,
        );
      await sleep(20);
    }
  };
  await waitFor((f) => f.t === 'ready');
  const closed = new Promise<number>((r) => ws.once('close', (c) => r(c)));
  return { ws, frames, waitFor, closed };
}

async function startExtraGateway() {
  const g = await createGatewayServer({
    config: h.config,
    connections: h.conn,
    version: 'test',
    logger: createLogger('gateway', 'silent'),
  });
  await new Promise<void>((r) => g.server.listen(0, '127.0.0.1', r));
  return { ...g, url: `ws://127.0.0.1:${(g.server.address() as AddressInfo).port}/ws` };
}

const waitUntil = async (
  cond: () => boolean | Promise<boolean>,
  timeoutMs: number,
  what: string,
) => {
  const deadline = Date.now() + timeoutMs;
  while (!(await cond())) {
    if (Date.now() > deadline) throw new Error(`timeout: ${what}`);
    await sleep(25);
  }
};

describe('RT-03 게이트웨이 강제 종료 → 다른 게이트웨이로 재연결', () => {
  it('RT-03 게이트웨이가 죽은 동안과 재구독 도중에 보낸 메시지를 유실·중복 없이 채널 seq 순서대로 받는다', async () => {
    const run = `gw-kill-${Date.now()}`;
    const gwA = await startExtraGateway();
    const a = await connectTo(gwA.url, alice, { [wid]: await cursorOf(alice) });
    for (let i = 0; i < 5; i++) await send(bob, general, `${run} a${i}`);
    await a.waitFor((f) => f.t === 'event' && f.data?.message?.contentText === `${run} a4`);
    // 강제 종료: 클라이언트 쪽에서는 1006(비정상 종료). 서버는 정리 없이 사라진다
    a.ws.terminate();
    await gwA.close();
    for (let i = 0; i < 20; i++) await send(bob, general, `${run} b${i}`);
    // 커서 = 받은 이벤트 중 가장 큰 seq (04 §7.5 3)
    const cursor = Math.max(...a.frames.filter((f) => f.t === 'event').map((f) => f.seq as number));
    const gwB = await startExtraGateway();
    // 재구독(재전송 중)과 동시에 새 메시지가 계속 들어온다: 재전송 + 실시간 큐 병합 경로
    const live = (async () => {
      for (let i = 0; i < 20; i++) await send(bob, general, `${run} c${i}`);
    })();
    const b = await connectTo(gwB.url, alice, { [wid]: cursor });
    await live;
    await b.waitFor(
      (f) => f.t === 'event' && f.data?.message?.contentText === `${run} c19`,
      10_000,
    );
    await sleep(300);
    const got = [...texts(a.frames, run), ...texts(b.frames, run)];
    const want = [
      ...Array.from({ length: 5 }, (_, i) => `${run} a${i}`),
      ...Array.from({ length: 20 }, (_, i) => `${run} b${i}`),
      ...Array.from({ length: 20 }, (_, i) => `${run} c${i}`),
    ];
    expect(got).toEqual(want); // 유실 없음, 중복 없음, 순서 그대로
    const bEvents = b.frames.filter((f) => f.t === 'event');
    expect(strictlyIncreasing(bEvents.map((f) => f.seq))).toBe(true);
    expect(bEvents[0].seq).toBe(cursor + 1); // 바로 다음 seq부터 (alice는 워크스페이스 이벤트를 모두 받는 사용자)
    expect(b.frames.some((f) => f.t === 'resync_required')).toBe(false);
    b.ws.close();
    await gwB.close();
  });
});

describe('04 §7.4 Redis 구독 연결 끊김 → 복구', () => {
  /** 구독 연결의 재연결을 1.5초 늦춘 게이트웨이: 끊긴 동안 발행된 이벤트는 Pub/Sub에서 사라진다 */
  async function gatewayWithSlowResubscribe() {
    const redisUrl = h.config.WEAVE_REDIS_URL;
    const subscriber = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      retryStrategy: () => 1500,
    });
    subscriber.on('error', () => {}); // 이 테스트가 만든 연결의 끊김 오류는 기대한 것
    const gw = new Gateway({
      db: h.conn.db,
      redis: h.conn.redis,
      subscriber,
      logger: createLogger('gateway', 'silent'),
      allowedOrigins: [ORIGIN],
    });
    const server = createServer();
    await gw.attach(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
    const reconnected = () => new Promise<void>((r) => subscriber.once('ready', () => r()));
    const close = async () => {
      await gw.close();
      await new Promise<void>((r) => server.close(() => r()));
      subscriber.disconnect();
    };
    return { gw, subscriber, url, reconnected, close };
  }

  it('RT-02 구독 연결이 끊긴 사이 발행된 메시지는, 그 뒤 다른 이벤트가 없어도 다시 연결된 뒤 전달된다', async () => {
    const run = `redis-tail-${Date.now()}`;
    const g = await gatewayWithSlowResubscribe();
    const c = await connectTo(g.url, alice, { [wid]: await cursorOf(alice) });
    const back = g.reconnected();
    await h.conn.redis.call('CLIENT', 'KILL', 'TYPE', 'pubsub'); // 서버 쪽에서 구독 연결만 끊는다
    const m1 = await send(bob, general, `${run} m1`); // 커밋 + PUBLISH 성공(받는 구독자 없음) → published_at 기록
    await back;
    await sleep(500);
    // 04 §7.4: 발행 유실은 Gateway가 seq 구멍으로 감지한다. 다음 이벤트가 오지 않으면 구멍을 알 수 없다
    let delivered = true;
    try {
      await c.waitFor((f) => f.t === 'event' && f.data?.message?.id === m1.id, 5_000);
    } catch {
      delivered = false;
    }
    c.ws.close();
    await g.close();
    expect(
      delivered,
      '끊긴 동안 발행된 m1이 재연결 후 5초 안에 오지 않았다 (다음 이벤트가 생길 때까지 지연)',
    ).toBe(true);
  });

  it('RT-02 구독 연결이 끊긴 사이 발행된 메시지는 다음 이벤트가 오면 DB에서 메워 순서대로 받는다 (중복 없음)', async () => {
    const run = `redis-gap-${Date.now()}`;
    const g = await gatewayWithSlowResubscribe();
    const c = await connectTo(g.url, alice, { [wid]: await cursorOf(alice) });
    const back = g.reconnected();
    await h.conn.redis.call('CLIENT', 'KILL', 'TYPE', 'pubsub');
    await send(bob, general, `${run} m1`);
    await send(bob, general, `${run} m2`);
    await back;
    await sleep(200);
    await send(bob, general, `${run} m3`); // 이것으로 구멍이 드러난다
    await c.waitFor((f) => f.t === 'event' && f.data?.message?.contentText === `${run} m3`, 5_000);
    await sleep(300);
    expect(texts(c.frames, run)).toEqual([`${run} m1`, `${run} m2`, `${run} m3`]);
    expect(strictlyIncreasing(c.frames.filter((f) => f.t === 'event').map((f) => f.seq))).toBe(
      true,
    );
    c.ws.close();
    await g.close();
  });

  it('04 §7.4 PUBLISH 하나가 빠진 뒤에도 메시지가 계속 오는 동안(초당 약 4건) 구멍을 2초 안에 메우고 뒤 메시지를 붙잡아 두지 않는다', async () => {
    const run = `gap-busy-${Date.now()}`;
    const ws = await connectWs(h, alice, { [wid]: await cursorOf(alice) });
    const publisher = h.app.get(Publisher);
    const original = publisher.publish.bind(publisher);
    let dropped = false;
    publisher.publish = async (events) => {
      if (!dropped) {
        dropped = true; // 커밋 직후 프로세스가 죽은 상황: 이 한 건만 발행되지 않는다
        return;
      }
      return original(events);
    };
    const has = (i: number) => texts(ws.frames, run).includes(`${run} ${i}`);
    let firstSeenAt: number | null = null; // 0번을 처음 받은 시점(몇 번째 전송 뒤인가)
    const started = Date.now();
    try {
      // 바쁜 워크스페이스: 빠진 0번 뒤로 200ms마다 한 건씩 약 5초 동안
      for (let i = 0; i < 20; i++) {
        await send(bob, general, `${run} ${i}`);
        await sleep(200);
        if (firstSeenAt === null && has(0)) firstSeenAt = Date.now() - started;
      }
      await waitUntil(() => texts(ws.frames, run).length === 20, 10_000, 'all 20 delivered');
      if (firstSeenAt === null) firstSeenAt = Date.now() - started;
    } finally {
      publisher.publish = original;
      ws.close();
    }
    expect(texts(ws.frames, run)).toEqual(Array.from({ length: 20 }, (_, i) => `${run} ${i}`));
    // GAP_WAIT_MS(500ms) + DB 읽기면 충분하다. 트래픽이 멈출 때까지 기다리면 전송 시간(약 5초)을 넘는다
    expect(
      firstSeenAt,
      `빠진 0번을 ${firstSeenAt}ms 뒤에야 받았다 (트래픽이 이어지는 동안 구멍 보충이 미뤄짐)`,
    ).toBeLessThan(2_000);
  });

  it('04 §7.4 PUBLISH가 실패한 이벤트(published_at 없음)는 Worker 재발행으로 연결 중인 클라이언트에 한 번만 간다', async () => {
    const run = `republish-${Date.now()}`;
    const { republishMissing } = await import('../../src/realtime/publisher/republisher.js');
    const ws = await connectWs(h, alice, { [wid]: await cursorOf(alice) });
    const m = await send(bob, general, `${run} m1`);
    await ws.waitFor((f) => f.t === 'event' && f.data?.message?.id === m.id);
    // 같은 이벤트를 "발행 실패"로 되돌린 뒤 재발행: 게이트웨이는 이미 보낸 seq라 다시 보내지 않아야 한다
    await h.conn.pool.query(
      `UPDATE events SET published_at = NULL, created_at = now() - interval '5 seconds'
        WHERE workspace_id = $1 AND type = 'message.created' AND payload->'message'->>'id' = $2`,
      [wid, m.id],
    );
    expect(await republishMissing(h.conn.db, h.conn.redis)).toBeGreaterThanOrEqual(1);
    await sleep(500);
    expect(ws.frames.filter((f) => f.t === 'event' && f.data?.message?.id === m.id)).toHaveLength(
      1,
    );
    ws.close();
  });
});

describe('MSG-01 RT-05 API가 응답 전에 죽은 뒤 같은 clientMsgId로 재전송', () => {
  it('MSG-01 같은 clientMsgId를 동시에 5번 보내도 메시지는 하나, 201 한 번 + 200, message.created도 한 번', async () => {
    const run = `idem-${Date.now()}`;
    const ws = await connectWs(h, alice, { [wid]: await cursorOf(alice) });
    const clientMsgId = uuidv7();
    await h.conn.redis.del(`rl:msg:${bob.userId}`);
    const rs = await Promise.all(
      Array.from({ length: 5 }, () =>
        bob.api('POST', W(`/channels/${general}/messages`), { clientMsgId, contentJson: doc(run) }),
      ),
    );
    const statuses = rs.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 200, 200, 201]);
    expect(new Set(rs.map((r) => r.body.id)).size).toBe(1);
    const { rows } = await h.conn.pool.query(
      'SELECT count(*)::int AS n FROM messages WHERE workspace_id = $1 AND client_msg_id = $2',
      [wid, clientMsgId],
    );
    expect(rows[0].n).toBe(1);
    await ws.waitFor((f) => f.t === 'event' && f.data?.message?.clientMsgId === clientMsgId);
    await sleep(300);
    expect(
      ws.frames.filter((f) => f.t === 'event' && f.data?.message?.clientMsgId === clientMsgId),
    ).toHaveLength(1);
    ws.close();
  });

  it('MSG-01 커밋된 뒤 응답을 못 받은 경우(재전송 = 200)에도 같은 id·seq를 돌려주고 seq를 새로 쓰지 않는다', async () => {
    const clientMsgId = uuidv7();
    const first = await send(bob, general, `idem-after-${Date.now()}`, clientMsgId);
    await h.conn.redis.del(`rl:msg:${bob.userId}`);
    const again = await bob.api('POST', W(`/channels/${general}/messages`), {
      clientMsgId,
      contentJson: doc('다른 본문으로 재전송'),
    });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ id: first.id, seq: first.seq });
    const next = await send(bob, general, `idem-next-${Date.now()}`);
    expect(next.seq).toBe(first.seq + 1);
  });
});

describe('04 §8.5 Worker 강제 종료 → 재시작', () => {
  const mentionDoc = (uid: string, text: string) => ({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'mention', attrs: { kind: 'user', userId: uid, label: 'alice' } },
          { type: 'text', text: ` ${text}` },
        ],
      },
    ],
  });

  it('MSG-03 Worker가 없는 동안 쌓인 작업, 처리 도중 죽은 Worker가 잡고 있던 작업은 새 Worker가 정확히 한 번 처리한다', async () => {
    await h.jobs.stop(); // Worker 내려감
    const ws = await connectWs(h, alice, { [wid]: await cursorOf(alice) });
    await h.conn.redis.del(`rl:msg:${bob.userId}`);
    const sent = await Promise.all(
      [0, 1].map((i) =>
        bob.api('POST', W(`/channels/${general}/messages`), {
          clientMsgId: uuidv7(),
          contentJson: mentionDoc(alice.userId, `worker-kill ${i}`),
        }),
      ),
    );
    const ids = sent.map((r) => r.body.id as string);
    // 두 번째 작업을 "처리 중이던 Worker"가 잠근 채 죽는다: 잠근 백엔드를 강제 종료 → 롤백, 잠금 해제
    const locker = new pg.Client({ connectionString: h.config.WEAVE_DATABASE_URL });
    await locker.connect();
    locker.on('error', () => {});
    await locker.query('BEGIN');
    const { rows: locked } = await locker.query(
      `SELECT id FROM jobs WHERE kind = 'notify.message' AND payload->>'messageId' = $1 FOR UPDATE`,
      [ids[1]],
    );
    expect(locked).toHaveLength(1);
    const pid = (await locker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    // 새 Worker 시작 (잠긴 행은 SKIP LOCKED로 건너뛰고, 잠금이 풀리면 가져간다)
    const ctx = {
      config: h.config,
      connections: h.conn,
      version: 'test',
      logger: createLogger('worker', 'silent'),
    };
    const w2 = createJobRunner(ctx);
    w2.runner.start();
    (h as { jobs: unknown }).jobs = w2.runner;
    await sleep(300);
    await h.conn.pool.query('SELECT pg_terminate_backend($1)', [pid]);
    await locker.end().catch(() => {});
    await waitForJobs(h, 10_000);
    for (const id of ids) {
      const inbox = await h.conn.pool.query(
        'SELECT count(*)::int AS n FROM mention_inbox WHERE user_id = $1 AND message_id = $2',
        [alice.userId, id],
      );
      const act = await h.conn.pool.query(
        'SELECT count(*)::int AS n FROM activities WHERE user_id = $1 AND message_id = $2',
        [alice.userId, id],
      );
      expect([inbox.rows[0].n, act.rows[0].n]).toEqual([1, 1]);
    }
    // Activity 이벤트도 메시지마다 정확히 한 번
    await ws.waitFor(
      (f) => f.type === 'activity.created' && f.data?.activity?.messageId === ids[1],
      5_000,
    );
    for (const id of ids)
      expect(
        ws.frames.filter(
          (f) => f.type === 'activity.created' && f.data?.activity?.messageId === id,
        ),
      ).toHaveLength(1);
    ws.close();
  });
});

describe('RT-03 오래 끊긴 클라이언트 → resync_required', () => {
  it('RT-03 끊긴 동안 이벤트가 1만 건을 넘으면 WS는 resync_required, GET /sync는 resyncRequired로 같은 판정을 한다', async () => {
    const cursor = await cursorOf(alice);
    // 1만 1건을 한 번에 기록 (아무도 받지 않는 user 대상 이벤트, 발행 완료로 표시)
    await h.conn.pool.query(
      `WITH c AS (UPDATE workspace_event_counters SET last_seq = last_seq + 10001 WHERE workspace_id = $1 RETURNING last_seq)
       INSERT INTO events (workspace_id, seq, type, audience_kind, audience_id, payload, published_at)
       SELECT $1, c.last_seq - 10001 + g, 'draft.updated', 'user', $2, '{}'::jsonb, now()
         FROM c, generate_series(1, 10001) g`,
      [wid, uuidv7()],
    );
    const ws = await connectWs(h, alice, { [wid]: cursor });
    const r = await ws.waitFor((f) => f.t === 'resync_required');
    expect(r.wid).toBe(wid);
    expect(ws.events()).toHaveLength(0);
    const sync = await alice.api('GET', `/sync?cursors=${wid}:${cursor}`);
    expect(sync.status).toBe(200);
    expect(JSON.stringify(sync.body)).toContain('"resyncRequired":true');
    // 전체를 다시 불러온 뒤(bootstrap 커서)로는 정상 재개
    const fresh = await connectWs(h, alice, { [wid]: await cursorOf(alice) });
    const m = await send(bob, general, `after-resync-${Date.now()}`);
    await fresh.waitFor((f) => f.t === 'event' && f.data?.message?.id === m.id);
    expect(fresh.frames.some((f) => f.t === 'resync_required')).toBe(false);
    ws.close();
    fresh.close();
  });

  it('RT-03 보관 기간(48시간)이 지나 커서 다음 이벤트가 지워졌으면 WS·/sync 모두 resync', async () => {
    const cursor = await cursorOf(alice);
    await send(bob, general, `retention-${Date.now()}`);
    await send(bob, general, `retention2-${Date.now()}`);
    // 파티션 DROP 흉내: 커서 바로 다음 이벤트를 지운다
    await h.conn.pool.query('DELETE FROM events WHERE workspace_id = $1 AND seq = $2', [
      wid,
      cursor + 1,
    ]);
    const ws = await connectWs(h, alice, { [wid]: cursor });
    await ws.waitFor((f) => f.t === 'resync_required');
    expect(ws.events()).toHaveLength(0);
    const sync = await alice.api('GET', `/sync?cursors=${wid}:${cursor}`);
    expect(JSON.stringify(sync.body)).toContain('"resyncRequired":true');
    ws.close();
  });
});

describe('NOTI-01 NOTI-04 여러 기기(웹 탭 2개 + 데스크톱)의 읽음 위치·알림 수렴', () => {
  it('NOTI-04 멘션 알림은 세 연결 중 데스크톱 한 곳에만, NOTI-01 한 탭에서 읽으면 나머지 기기와 끊겼다 돌아온 기기가 같은 읽음 위치·멘션 0으로 수렴한다', async () => {
    const desktopSession = await login(h, 'alice');
    const cursor = { [wid]: await cursorOf(alice) };
    const [tab1, tab2, desk] = await Promise.all([
      connectWs(h, alice, cursor),
      connectWs(h, alice, cursor),
      connectWs(h, desktopSession, cursor),
    ]);
    const focus = (c: typeof tab1, state: string, clientType: string) =>
      c.ws.send(
        JSON.stringify({
          t: 'focus',
          state,
          wid,
          channelId: null,
          clientType,
          notifyPermission: 'granted',
        }),
      );
    focus(tab1, 'active', 'web');
    focus(tab2, 'hidden', 'web');
    focus(desk, 'idle', 'desktop');
    await sleep(200);
    await h.conn.redis.del(`rl:msg:${bob.userId}`);
    const r = await bob.api('POST', W(`/channels/${general}/messages`), {
      clientMsgId: uuidv7(),
      contentJson: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'mention', attrs: { kind: 'user', userId: alice.userId, label: 'alice' } },
              { type: 'text', text: ' 여러 기기 확인' },
            ],
          },
        ],
      },
    });
    const msg = r.body as { id: string; seq: number };
    await waitForJobs(h);
    await desk.waitFor((f) => f.type === 'notification' && f.data?.messageId === msg.id, 5_000);
    // 멘션 수(read_state.updated)는 세 기기 모두에
    for (const c of [tab1, tab2, desk])
      await c.waitFor(
        (f) =>
          f.type === 'read_state.updated' &&
          f.data.channelId === general &&
          f.data.mentionCount >= 1,
        5_000,
      );
    // 데스크톱은 잠깐 끊긴다(절전)
    const deskCursor = Math.max(...desk.events().map((f: any) => f.seq as number));
    desk.close();
    // 탭 1에서 읽음
    const read = await alice.api('POST', W(`/channels/${general}/read`), { seq: msg.seq });
    expect(read.status).toBe(200);
    const final = (f: any) =>
      f.type === 'read_state.updated' &&
      f.data.channelId === general &&
      f.data.lastReadSeq === msg.seq;
    const t2 = await tab2.waitFor(final, 5_000);
    expect(t2.data.mentionCount).toBe(0);
    // 데스크톱이 돌아오면 재전송으로 같은 값을 받는다
    const desk2 = await connectWs(h, desktopSession, { [wid]: deskCursor });
    const d2 = await desk2.waitFor(final, 5_000);
    expect(d2.data.mentionCount).toBe(0);
    await sleep(300);
    // 알림은 전체에서 한 번 (끊겼다 돌아온 데스크톱에 다시 띄우지 않는다: ephemeral이라 재전송 없음)
    const notes = [tab1, tab2, desk, desk2].flatMap((c) =>
      c.frames.filter((f: any) => f.type === 'notification' && f.data?.messageId === msg.id),
    );
    expect(notes).toHaveLength(1);
    // 서버의 권위 있는 값도 같다 (두 세션 모두)
    for (const s of [alice, desktopSession]) {
      const b = (await s.api('GET', W('/bootstrap'))).body;
      const ch = b.channels.find((c: { id: string }) => c.id === general);
      expect([ch.lastReadSeq, ch.mentionCount]).toEqual([msg.seq, 0]);
    }
    [tab1, tab2, desk2].forEach((c) => c.close());
  });
});
