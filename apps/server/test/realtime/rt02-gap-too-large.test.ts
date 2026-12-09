import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Redis } from 'ioredis';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createLogger } from '../../src/common/infra/logger.js';
import { Gateway } from '../../src/realtime/gateway/gateway.js';
import { MAX_REPLAY } from '../../src/realtime/replay/replay.js';
import {
  doc,
  login,
  ORIGIN,
  sleep,
  startHarness,
  type Harness,
  type Session,
} from '../integration/harness.js';

/*
 * RT-02 / OPS L6: 게이트웨이가 DB에서 메울 구간이 재전송 한도(1만 건)를 넘으면 읽지 않고,
 * 정렬기를 앞으로 옮긴 뒤 그 워크스페이스 구독자에게 resync_required를 보낸다. 그 뒤 실시간 전달은 이어진다
 */
let h: Harness;
let alice: Session;
let bob: Session;
let wid: string;
let cid: string;

beforeAll(async () => {
  h = await startHarness();
  [alice, bob] = await Promise.all([login(h, 'alice'), login(h, 'bob')]);
  wid = ((await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>).find(
    (w) => w.slug === 'weave-dev',
  )!.id;
  cid = (
    await h.conn.pool.query<{ id: string }>(
      "SELECT id FROM channels WHERE workspace_id = $1 AND name = 'general'",
      [wid],
    )
  ).rows[0]!.id;
}, 300_000);
afterAll(async () => h?.close());

describe('RT-02 OPS 너무 큰 구멍', () => {
  it('RT-02 OPS 메울 구간이 1만 건을 넘으면 DB에서 읽지 않고 구독자에게 resync_required, 그 뒤 새 이벤트는 바로 온다', async () => {
    const subscriber = new Redis(h.config.WEAVE_REDIS_URL, { maxRetriesPerRequest: null });
    const gw = new Gateway({
      db: h.conn.db,
      redis: h.conn.redis,
      subscriber,
      logger: createLogger('gateway', 'silent'),
      allowedOrigins: [ORIGIN],
      catchUpIntervalMs: 200,
    });
    const server = createServer();
    await gw.attach(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
    const ticket = (await alice.api('POST', '/realtime/ticket')).body.ticket as string;
    const ws = new WebSocket(`${url}?ticket=${ticket}`, { headers: { origin: ORIGIN } });
    const frames: any[] = [];
    ws.on('message', (d) => frames.push(JSON.parse(d.toString())));
    await new Promise<void>((r, j) => {
      ws.once('open', () => r());
      ws.once('error', j);
    });
    ws.send(JSON.stringify({ t: 'subscribe', cursors: {} }));
    const waitFor = async (pred: (f: any) => boolean, ms: number) => {
      const end = Date.now() + ms;
      for (;;) {
        const f = frames.find(pred);
        if (f) return f;
        if (Date.now() > end) throw new Error(`timeout: ${frames.map((x) => x.t).join(',')}`);
        await sleep(20);
      }
    };
    await waitFor((f) => f.t === 'ready', 3_000);
    // 이 게이트웨이가 모르는 사이 1만 건 넘게 기록된 상황(긴 구독 끊김): 이벤트 행 없이 카운터만 건너뛴다
    const before = Number(
      (
        await h.conn.pool.query<{ s: string }>(
          'UPDATE workspace_event_counters SET last_seq = last_seq + $2 WHERE workspace_id = $1 RETURNING last_seq AS s',
          [wid, MAX_REPLAY + 1],
        )
      ).rows[0]!.s,
    );
    await waitFor((f) => f.t === 'resync_required' && f.wid === wid, 3_000);
    // 그 뒤 새 메시지는 구멍 대기 없이 온다
    await h.conn.redis.del(`rl:msg:${bob.userId}`);
    const text = `after-skip-${uuidv7()}`;
    const started = Date.now();
    const r = await bob.api('POST', `/workspaces/${wid}/channels/${cid}/messages`, {
      clientMsgId: uuidv7(),
      contentJson: doc(text),
    });
    expect(r.status).toBe(201);
    const ev = await waitFor(
      (f) => f.t === 'event' && f.data?.message?.contentText === text,
      2_000,
    );
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(ev.seq).toBeGreaterThan(before);
    expect(frames.filter((f) => f.t === 'resync_required')).toHaveLength(1);
    // 건너뛴 뒤 서버 위치(bootstrap 커서)로 붙은 연결은 resync를 받지 않는다
    const t2 = (await alice.api('POST', '/realtime/ticket')).body.ticket as string;
    const ws2 = new WebSocket(`${url}?ticket=${t2}`, { headers: { origin: ORIGIN } });
    const frames2: any[] = [];
    ws2.on('message', (d) => frames2.push(JSON.parse(d.toString())));
    await new Promise<void>((res, j) => {
      ws2.once('open', () => res());
      ws2.once('error', j);
    });
    ws2.send(JSON.stringify({ t: 'subscribe', cursors: {} }));
    await sleep(800);
    expect(frames2.some((f) => f.t === 'ready')).toBe(true);
    expect(frames2.filter((f) => f.t === 'resync_required')).toEqual([]);
    ws2.close();
    ws.close();
    await gw.close();
    await new Promise<void>((res) => server.close(() => res()));
    subscriber.disconnect();
  });
});
