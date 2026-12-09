import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { JOB_KINDS, jobs, type JobKind } from '@weave/db';
import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createConnections } from '../../src/common/infra/connections.js';
import { lifecycle } from '../../src/common/infra/lifecycle.js';
import { createLogger } from '../../src/common/infra/logger.js';
import { createApiApp } from '../../src/roles/api.js';
import { createGatewayServer } from '../../src/roles/gateway.js';
import { JobRunner, type AnyJobHandler } from '../../src/jobs/runner.js';
import { Publisher } from '../../src/realtime/publisher/publisher.js';
import { CLOSE_SERVICE_RESTART } from '../../src/realtime/gateway/gateway.js';
import {
  ORIGIN,
  PASSWORD,
  client,
  doc,
  login,
  sleep,
  startHarness,
  type Harness,
  type Session,
} from './harness.js';

/*
 * 11주차 안정화(OPS, 09 운영 문서). 요구사항 ID가 없는 운영 항목은 OPS- 접두어를 쓴다.
 * - OPS-SHUTDOWN: gateway 1012, api 처리 중 요청 마무리, worker 현재 작업 마무리
 * - OPS-HEALTH: readiness가 DB 장애에서 503, liveness는 200
 * - OPS-LOG: 요청 로그에 requestId·userId, 비밀 값 가림
 * - ADM-01·ADM-02·WS-05 감사 로그
 * - OPS-METRICS: /metrics 접근 제한
 */

let h: Harness;
let alice: Session;
let bob: Session;
let wid: string;
const METRICS_TOKEN = 'm'.repeat(40);

const ctxOf = (logger = createLogger('api', 'silent')) => ({
  config: h.config,
  connections: h.conn,
  version: 'test',
  logger,
});

async function newApi(
  over: Partial<Harness['config']> = {},
  logger = createLogger('api', 'silent'),
) {
  const app = await createApiApp({ ...ctxOf(logger), config: { ...h.config, ...over } });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

beforeAll(async () => {
  h = await startHarness();
  [alice, bob] = await Promise.all([login(h, 'alice'), login(h, 'bob')]);
  const list = (await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>;
  wid = list.find((w) => w.slug === 'weave-dev')!.id;
}, 300_000);
afterAll(async () => {
  lifecycle.reset();
  await h?.close();
});

describe('OPS-SHUTDOWN 역할별 graceful shutdown', () => {
  it('OPS-SHUTDOWN gateway는 열린 연결을 1012(Service Restart)로 닫고, 종료 중 새 업그레이드는 받지 않는다', async () => {
    const gw = await createGatewayServer(
      { ...ctxOf(), logger: createLogger('gateway', 'silent') },
      { closeGraceMs: 1_000 },
    );
    await new Promise<void>((r) => gw.server.listen(0, '127.0.0.1', r));
    const url = `ws://127.0.0.1:${(gw.server.address() as AddressInfo).port}/ws`;
    const ticket = (await alice.api('POST', '/realtime/ticket')).body.ticket as string;
    const ws = new WebSocket(`${url}?ticket=${ticket}`, { headers: { origin: ORIGIN } });
    const hello = new Promise<void>((resolve, reject) => {
      ws.on('message', (d) => {
        if (JSON.parse(d.toString()).t === 'hello') resolve();
      });
      ws.once('error', reject);
    });
    await hello;
    expect(gw.gateway.connectionCount).toBe(1);
    const closed = new Promise<{ code: number; reason: string }>((resolve) =>
      ws.once('close', (code, reason) => resolve({ code, reason: reason.toString() })),
    );
    const started = Date.now();
    const closing = gw.close();
    expect(await closed).toEqual({ code: CLOSE_SERVICE_RESTART, reason: 'restart' });
    await closing;
    // 클라이언트가 close에 응답했으므로 유예 시간(1초)을 다 기다리지 않는다
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(gw.gateway.connectionCount).toBe(0);
  });

  it('OPS-SHUTDOWN api는 처리 중인 요청을 끝까지 응답하고 닫는다. 닫은 뒤에는 연결을 받지 않는다', async () => {
    const app = await createApiApp(ctxOf());
    const fastify = app.getHttpAdapter().getInstance();
    fastify.get('/__ops_slow', async () => {
      await sleep(400);
      return { done: true };
    });
    await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${(fastify.server.address() as AddressInfo).port}`;
    const inflight = fetch(`${base}/__ops_slow`);
    await sleep(100); // 요청이 처리 중일 때 종료를 시작한다
    const closing = app.close();
    const r = await inflight;
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ done: true });
    await closing;
    await expect(fetch(`${base}/api/v1/health`)).rejects.toThrow();
  });

  it('OPS-SHUTDOWN worker는 지금 처리 중인 작업을 끝내고(행 잠금 반환) 새 작업은 가져가지 않는다', async () => {
    await h.jobs.stop(); // 하네스의 처리기가 작업을 가져가지 않게 멈춘다 (이 파일의 마지막 작업 테스트)
    let started = 0;
    let finished = 0;
    const slow: AnyJobHandler = async () => {
      started++;
      await sleep(500);
      finished++;
    };
    const handlers = Object.fromEntries(JOB_KINDS.map((k) => [k, slow])) as Record<
      JobKind,
      AnyJobHandler
    >;
    const runner = new JobRunner({
      db: h.conn.db,
      publisher: new Publisher(h.conn.db, h.conn),
      blocking: h.conn.redis.duplicate(),
      handlers,
      logger: createLogger('worker', 'silent'),
      pollSec: 1,
      lanes: [{ name: 'ops', kinds: ['mail.invite'], concurrency: 1 }],
    });
    const first = uuidv7();
    const second = uuidv7();
    await h.conn.db
      .insert(jobs)
      .values({ id: first, workspaceId: wid, kind: 'mail.invite', payload: {} });
    runner.start();
    for (let i = 0; i < 50 && started === 0; i++) await sleep(20);
    expect(started).toBe(1);
    // 처리 중에 두 번째 작업이 들어오고, 곧바로 종료 신호
    await h.conn.db
      .insert(jobs)
      .values({ id: second, workspaceId: wid, kind: 'mail.invite', payload: {} });
    await runner.stop();
    expect(finished).toBe(1);
    expect(started).toBe(1);
    const left = await h.conn.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(eq(jobs.kind, 'mail.invite'));
    expect(left.map((j) => j.id)).toEqual([second]);
    // 잠금이 남아 있지 않다: 다른 트랜잭션이 NOWAIT로 바로 잠글 수 있다
    await h.conn.pool.query('BEGIN');
    try {
      const r = await h.conn.pool.query('SELECT id FROM jobs WHERE id = $1 FOR UPDATE NOWAIT', [
        second,
      ]);
      expect(r.rowCount).toBe(1);
    } finally {
      await h.conn.pool.query('ROLLBACK');
    }
    await h.conn.db.delete(jobs).where(eq(jobs.id, second));
  });
});

describe('OPS-HEALTH liveness / readiness', () => {
  it('OPS-HEALTH 정상이면 /health/ready는 postgres·redis·storage 모두 up', async () => {
    const r = await client(h)('GET', '/health/ready');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      status: 'ok',
      role: 'api',
      checks: { postgres: 'up', redis: 'up', storage: 'up', accepting: 'up' },
    });
    const live = await client(h)('GET', '/health');
    expect(live.status).toBe(200);
    expect(live.body).toMatchObject({ status: 'ok', role: 'api', checks: {} });
  });

  it('OPS-HEALTH DB가 내려가면 readiness는 503(postgres down), liveness는 200 — api·gateway 모두', async () => {
    const down = createConnections({
      WEAVE_DATABASE_URL: 'postgres://weave:x@127.0.0.1:1/weave',
      WEAVE_REDIS_URL: h.config.WEAVE_REDIS_URL,
    });
    try {
      const ctx = { ...ctxOf(), connections: down };
      const app = await createApiApp(ctx);
      await app.init();
      const inject = (url: string) =>
        app.getHttpAdapter().getInstance().inject({ method: 'GET', url });
      const ready = await inject('/api/v1/health/ready');
      expect(ready.statusCode).toBe(503);
      expect(ready.json()).toMatchObject({
        status: 'degraded',
        checks: { postgres: 'down', redis: 'up', storage: 'up' },
      });
      expect((await inject('/api/v1/health')).statusCode).toBe(200);
      await app.close();

      const gw = await createGatewayServer({ ...ctx, logger: createLogger('gateway', 'silent') });
      await new Promise<void>((r) => gw.server.listen(0, '127.0.0.1', r));
      const base = `http://127.0.0.1:${(gw.server.address() as AddressInfo).port}`;
      const gready = await fetch(`${base}/health/ready`);
      expect(gready.status).toBe(503);
      expect(((await gready.json()) as { checks: Record<string, string> }).checks.postgres).toBe(
        'down',
      );
      expect((await fetch(`${base}/health`)).status).toBe(200);
      await gw.close();
    } finally {
      await down.close();
    }
  });

  it('OPS-HEALTH 종료 중(draining)이면 readiness 503(accepting down)', async () => {
    lifecycle.startDraining();
    try {
      const r = await client(h)('GET', '/health/ready');
      expect(r.status).toBe(503);
      expect(r.body.checks.accepting).toBe('down');
    } finally {
      lifecycle.reset();
    }
  });
});

describe('OPS-LOG 구조화 로그와 비밀 가림', () => {
  it('OPS-LOG 요청 로그는 JSON이고 requestId·userId·workspaceId가 붙으며, 비밀번호·토큰·본문·서명 URL은 남지 않는다', async () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        lines.push(...String(chunk).split('\n').filter(Boolean));
        cb();
      },
    });
    const logger = createLogger('api', 'trace', sink);
    const app = await newApi({}, logger);
    const hh = { ...h, app } as Harness;
    const secretText = `기밀-본문-${uuidv7()}`;
    // 로그인: 요청 본문의 비밀번호, 응답의 Access 토큰
    const s = await login(hh, 'carol');
    const ticket = (await s.api('POST', '/realtime/ticket')).body.ticket as string;
    const [general] = (
      await h.conn.pool.query<{ id: string }>(
        "SELECT id FROM channels WHERE workspace_id = $1 AND name = 'general'",
        [wid],
      )
    ).rows;
    await h.conn.redis.del(`rl:msg:${s.userId}`);
    const sent = await s.api('POST', `/workspaces/${wid}/channels/${general!.id}/messages`, {
      clientMsgId: uuidv7(),
      contentJson: doc(secretText),
    });
    expect(sent.status).toBe(201);
    const prep = await s.api('POST', `/workspaces/${wid}/files`, {
      name: 'a.txt',
      size: 3,
      mime: 'text/plain',
    });
    expect(prep.status).toBe(201);
    const presigned = prep.body.upload.url as string;
    expect(presigned).toMatch(/X-Amz-Signature=/i);
    // 안전망: 누가 실수로 비밀 값을 로그에 넣어도 가려진다
    logger.info(
      {
        upload: prep.body.upload,
        password: PASSWORD,
        nested: { accessToken: s.token, message: { contentText: secretText } },
        note: `see ${presigned} and Bearer ${s.token}`,
      },
      'careless log',
    );
    logger.error({ err: new Error(`fetch failed: ${presigned}`) }, 'careless error');
    await app.close();

    const parsed = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(parsed.length).toBeGreaterThan(5);
    const all = lines.join('\n');
    for (const secret of [PASSWORD, s.token, ticket, secretText, presigned]) {
      expect(all.includes(secret), `로그에 비밀 값이 남았다: ${secret.slice(0, 20)}…`).toBe(false);
    }
    expect(all).not.toMatch(/X-Amz-Signature/i);
    // 요청 단위 문맥
    const done = parsed.filter(
      (l) => l.msg === 'request completed' && String(l.url).includes('/messages'),
    );
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({
      level: 'info',
      role: 'api',
      userId: s.userId,
      workspaceId: wid,
      requestId: sent.headers['x-request-id'],
    });
    expect(String(done[0]!.requestId)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('OPS-LOG X-Request-Id는 신뢰하는 프록시 뒤(WEAVE_TRUST_PROXY)에서 형식이 맞을 때만 이어 쓰고, 아니면 서버가 만든다', async () => {
    const injectTo = (app: Harness['app'], id: string) =>
      app
        .getHttpAdapter()
        .getInstance()
        .inject({ method: 'GET', url: '/api/v1/health', headers: { 'x-request-id': id } });
    // 기본(프록시 신뢰 안 함): 클라이언트가 보낸 값은 쓰지 않는다
    const direct = (await injectTo(h.app, 'client-chosen-id-1')).headers['x-request-id'];
    expect(direct).not.toBe('client-chosen-id-1');
    expect(String(direct)).toMatch(/^[0-9a-f-]{36}$/);
    const proxied = await newApi({ WEAVE_TRUST_PROXY: 1 });
    expect((await injectTo(proxied, 'lb-abc12345')).headers['x-request-id']).toBe('lb-abc12345');
    const bad = (await injectTo(proxied, 'bad id\nforged=1')).headers['x-request-id'];
    expect(bad).not.toContain('forged');
    await proxied.close();
  });
});

describe('ADM 감사 로그 (09 §4.4)', () => {
  const W = (p = '') => `/workspaces/${wid}${p}`;
  const audit = async (since: Date) =>
    (
      await h.conn.pool.query<{
        actor_id: string;
        action: string;
        target_user_id: string | null;
        details: Record<string, unknown>;
        request_id: string | null;
      }>(
        'SELECT actor_id, action, target_user_id, details, request_id FROM audit_logs WHERE workspace_id = $1 AND created_at >= $2 ORDER BY created_at, id',
        [wid, since],
      )
    ).rows;

  it('ADM-01 ADM-02 WS-05 역할 변경·비활성화·재활성화·slug 변경·설정 변경·소유권 이전이 감사 로그에 남는다', async () => {
    const since = new Date(Date.now() - 1000);
    const dave = (
      await h.conn.pool.query<{ id: string }>(
        "SELECT id FROM users WHERE email = 'dave@sae-a.test'",
      )
    ).rows[0]!.id;
    const role = await alice.api('PATCH', W(`/members/${dave}`), { role: 'admin' });
    expect(role.status).toBe(200);
    expect(
      (await alice.api('PATCH', W(`/members/${dave}`), { status: 'deactivated' })).status,
    ).toBe(200);
    expect((await alice.api('PATCH', W(`/members/${dave}`), { status: 'active' })).status).toBe(
      200,
    );
    expect((await alice.api('PATCH', W(), { slug: 'weave-ops' })).status).toBe(200);
    expect((await alice.api('PATCH', W(), { whoCanInvite: 'admins' })).status).toBe(200);
    const t = await alice.api('POST', W('/transfer-ownership'), {
      userId: bob.userId,
      password: PASSWORD,
    });
    expect(t.status).toBe(200);
    const rows = await audit(since);
    expect(rows.map((r) => [r.action, r.actor_id, r.target_user_id])).toEqual([
      ['member.role_changed', alice.userId, dave],
      ['member.deactivated', alice.userId, dave],
      ['member.reactivated', alice.userId, dave],
      ['workspace.slug_changed', alice.userId, null],
      ['workspace.settings_changed', alice.userId, null],
      ['workspace.ownership_transferred', alice.userId, bob.userId],
    ]);
    expect(rows[0]!.details).toEqual({ before: 'member', after: 'admin' });
    expect(rows[3]!.details).toEqual({ before: 'weave-dev', after: 'weave-ops' });
    expect(rows[4]!.details).toEqual({
      before: { whoCanInvite: 'members' },
      after: { whoCanInvite: 'admins' },
    });
    expect(rows[0]!.request_id).toBe(role.headers['x-request-id']);
    // 비밀번호는 남기지 않는다
    expect(JSON.stringify(rows)).not.toContain(PASSWORD);
    // 되돌린다 (다른 테스트에 영향 없게)
    expect(
      (
        await bob.api('POST', W('/transfer-ownership'), {
          userId: alice.userId,
          password: PASSWORD,
        })
      ).status,
    ).toBe(200);
    expect((await alice.api('PATCH', W(), { whoCanInvite: 'members' })).status).toBe(200);
    expect((await alice.api('PATCH', W(`/members/${dave}`), { role: 'member' })).status).toBe(200);
  });

  it('ADM-01 권한 없는 시도(403)와 바뀌지 않은 요청은 감사 로그를 남기지 않는다', async () => {
    const since = new Date(Date.now() - 50);
    await sleep(60);
    const carol = await login(h, 'carol');
    expect((await carol.api('PATCH', W(`/members/${bob.userId}`), { role: 'member' })).status).toBe(
      403,
    );
    expect((await alice.api('PATCH', W(), { whoCanInvite: 'members' })).status).toBe(200);
    expect(await audit(new Date(since.getTime() + 60))).toEqual([]);
  });

  it('ADM 감사 로그는 추가만 된다: UPDATE·DELETE는 DB가 거절한다', async () => {
    await expect(
      h.conn.pool.query("UPDATE audit_logs SET action = 'member.deactivated'"),
    ).rejects.toThrow(/append-only/);
    await expect(h.conn.pool.query('DELETE FROM audit_logs')).rejects.toThrow(/append-only/);
  });
});

describe('OPS-METRICS /metrics 접근 제한', () => {
  it('OPS-METRICS 토큰을 설정하지 않으면 /metrics는 꺼져 있다(404)', async () => {
    expect((await client(h)('GET', '/metrics')).status).toBe(404);
    expect((await alice.api('GET', '/metrics')).status).toBe(404);
  });

  it('OPS-METRICS 토큰이 없거나 틀리거나 사용자 세션이면 404, 맞으면 Prometheus 텍스트(HTTP·이벤트 발행 지연)', async () => {
    const app = await newApi({ WEAVE_METRICS_TOKEN: METRICS_TOKEN });
    const get = (auth?: string) =>
      app
        .getHttpAdapter()
        .getInstance()
        .inject({
          method: 'GET',
          url: '/api/v1/metrics',
          headers: auth ? { authorization: auth } : {},
        });
    expect((await get()).statusCode).toBe(404);
    expect((await get(`Bearer ${'x'.repeat(40)}`)).statusCode).toBe(404);
    expect((await get(`Bearer ${alice.token}`)).statusCode).toBe(404);
    expect((await get(METRICS_TOKEN)).statusCode).toBe(404); // Bearer 없이
    const ok = await get(`Bearer ${METRICS_TOKEN}`);
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['content-type']).toContain('text/plain');
    expect(ok.body).toContain('# TYPE weave_http_requests_total counter');
    expect(ok.body).toMatch(
      /weave_http_request_duration_seconds_bucket\{.*route="\/api\/v1\/workspaces\/:wid/,
    );
    // 위 테스트들이 메시지를 보냈다 → 커밋 후 PUBLISH 지연
    expect(ok.body).toContain('weave_event_publish_duration_seconds_count');
    // 경로 값(UUID)은 라벨에 들어가지 않는다
    expect(ok.body).not.toContain(wid);
    await app.close();
  });

  it('OPS-METRICS gateway도 같은 규칙이고 WS 연결 수를 낸다', async () => {
    const gw = await createGatewayServer({
      ...ctxOf(),
      config: { ...h.config, WEAVE_METRICS_TOKEN: METRICS_TOKEN },
      logger: createLogger('gateway', 'silent'),
    });
    await new Promise<void>((r) => gw.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(gw.server.address() as AddressInfo).port}`;
    expect((await fetch(`${base}/metrics`)).status).toBe(404);
    const ok = await fetch(`${base}/metrics`, {
      headers: { authorization: `Bearer ${METRICS_TOKEN}` },
    });
    expect(ok.status).toBe(200);
    expect(await ok.text()).toMatch(/^weave_ws_connections 0$/m);
    await gw.close();
  });
});
