import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Redis } from 'ioredis';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import type * as Replay from '../../src/realtime/replay/replay.js';
import { createLogger } from '../../src/common/infra/logger.js';
import { Gateway } from '../../src/realtime/gateway/gateway.js';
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
 * RT-02 / 04 §7.4 게이트웨이 재시작 직후 첫 구독 경합 (QA rt-chaos C1·C1'):
 * 구독이 워크스페이스 seq를 읽은 뒤 정렬기를 만들기 전에 PUBLISH된 이벤트가 버려져, 다음 이벤트가 올 때까지(수십 초) 전달되지 않았다.
 * loadViewerScopes가 끝난 직후에 메시지를 보내 이 구간을 결정적으로 만든다
 */
const hook = vi.hoisted(() => ({ afterScopes: null as null | (() => Promise<void>) }));
vi.mock('../../src/realtime/replay/replay.js', async (importOriginal) => {
  const orig = await importOriginal<typeof Replay>();
  return {
    ...orig,
    loadViewerScopes: async (...a: Parameters<typeof orig.loadViewerScopes>) => {
      const r = await orig.loadViewerScopes(...a);
      const f = hook.afterScopes;
      hook.afterScopes = null;
      if (f) await f();
      return r;
    },
  };
});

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

describe('RT-02 게이트웨이 재시작 직후 첫 구독', () => {
  it('RT-02 OPS 구독이 seq를 읽은 직후(정렬기 생성 전) 발행된 이벤트도 곧바로 전달된다', async () => {
    // 새 게이트웨이 = 정렬기가 하나도 없는 상태 (재시작 직후)
    const subscriber = new Redis(h.config.WEAVE_REDIS_URL, { maxRetriesPerRequest: null });
    const gw = new Gateway({
      db: h.conn.db,
      redis: h.conn.redis,
      subscriber,
      logger: createLogger('gateway', 'silent'),
      allowedOrigins: [ORIGIN],
      catchUpIntervalMs: 60_000, // 주기 안전망이 아니라 구독 시점 보충으로 오는지 본다
    });
    const server = createServer();
    await gw.attach(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
    const text = `seq-start-${uuidv7()}`;
    hook.afterScopes = async () => {
      await h.conn.redis.del(`rl:msg:${bob.userId}`);
      const r = await bob.api('POST', `/workspaces/${wid}/channels/${cid}/messages`, {
        clientMsgId: uuidv7(),
        contentJson: doc(text),
      });
      expect(r.status).toBe(201);
      await sleep(150); // PUBLISH가 이 게이트웨이에 도착할 시간 (아직 정렬기 없음)
    };
    const ticket = (await alice.api('POST', '/realtime/ticket')).body.ticket as string;
    const ws = new WebSocket(`${url}?ticket=${ticket}`, { headers: { origin: ORIGIN } });
    const frames: any[] = [];
    ws.on('message', (d) => frames.push(JSON.parse(d.toString())));
    await new Promise<void>((r, j) => {
      ws.once('open', () => r());
      ws.once('error', j);
    });
    ws.send(JSON.stringify({ t: 'subscribe', cursors: {} })); // 커서 없음 = 지금부터
    const started = Date.now();
    let got: any;
    while (!got && Date.now() - started < 3_000) {
      got = frames.find((f) => f.t === 'event' && f.data?.message?.contentText === text);
      await sleep(20);
    }
    ws.close();
    await gw.close();
    await new Promise<void>((r) => server.close(() => r()));
    subscriber.disconnect();
    expect(hook.afterScopes).toBeNull(); // 경합 구간을 실제로 지났다
    expect(got, '정렬기 생성 전에 발행된 메시지가 3초 안에 오지 않았다').toBeDefined();
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});
