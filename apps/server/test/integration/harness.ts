import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { runMigrations, seed, createDb } from '@weave/db';
import { startPostgres } from '@weave/db/testing';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import WebSocket from 'ws';
import { loadConfig, type Config } from '../../src/config.js';
import { createConnections, type Connections } from '../../src/common/infra/connections.js';
import { createLogger } from '../../src/common/infra/logger.js';
import { createApiApp } from '../../src/roles/api.js';
import { createGatewayServer } from '../../src/roles/gateway.js';
import { WRITE_LIMITS } from '../../src/common/rate-limit/rate-limit.js';
import { createJobRunner } from '../../src/roles/worker.js';
import type { JobRunner } from '../../src/jobs/runner.js';
import type { MemoryMailProvider, MemoryPushProvider, StorageProvider } from '@weave/providers';

export const PASSWORD = 'weave-dev-1234';
export const ORIGIN = 'http://localhost:5173';

export interface Harness {
  config: Config;
  conn: Connections;
  app: NestFastifyApplication;
  gatewayUrl: string;
  gateway: Awaited<ReturnType<typeof createGatewayServer>>;
  /** Worker의 jobs 처리기 (알림 대상 계산, 초대 메일) */
  jobs: JobRunner;
  /** WEAVE_MAIL_DRIVER=memory: 보낸 메일 */
  mail: MemoryMailProvider;
  /** WEAVE_PUSH_DRIVER=memory: 보낸 Web Push */
  push: MemoryPushProvider;
  /** SeaweedFS (infra와 같은 이미지) */
  storage: StorageProvider;
  close(): Promise<void>;
}

/** PG(+pg_bigm) + Redis 컨테이너 → 마이그레이션 → 시드(더미 계정 30명) → API·Gateway 기동 */
const SEAWEEDFS_IMAGE = 'chrislusf/seaweedfs:4.57';
const S3_KEYS = { accessKey: 'test-key', secretKey: 'test-secret-value' };

export async function startHarness(): Promise<Harness> {
  const [pg, redis, s3] = await Promise.all([
    startPostgres(),
    new GenericContainer('redis:7.4.7-alpine')
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
      .start(),
    new GenericContainer(SEAWEEDFS_IMAGE)
      .withCopyContentToContainer([
        {
          content: JSON.stringify({
            identities: [
              {
                name: 'test',
                credentials: [S3_KEYS],
                actions: ['Admin', 'Read', 'Write', 'List', 'Tagging'],
              },
            ],
          }),
          target: '/etc/seaweedfs/s3.json',
        },
      ])
      .withCommand([
        'server',
        '-dir=/data',
        '-s3',
        '-s3.port=8333',
        '-s3.config=/etc/seaweedfs/s3.json',
        '-ip.bind=0.0.0.0',
      ])
      .withExposedPorts(8333)
      .withWaitStrategy(Wait.forListeningPorts())
      .start(),
  ]);
  const config = loadConfig({
    NODE_ENV: 'test',
    WEAVE_DATABASE_URL: pg.url,
    WEAVE_REDIS_URL: `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`,
    WEAVE_JWT_SECRET: 'test-secret-test-secret-test-secret-1234',
    WEAVE_WEB_ORIGIN: ORIGIN,
    WEAVE_LOG_LEVEL: 'silent',
    WEAVE_MAIL_DRIVER: 'memory',
    WEAVE_PUSH_DRIVER: 'memory',
    // 테스트 푸시 서비스 호스트 (memory 드라이버라 실제로 연결하지 않는다)
    WEAVE_PUSH_ALLOWED_HOSTS: 'push.example',
    WEAVE_S3_ENDPOINT: `http://${s3.getHost()}:${s3.getMappedPort(8333)}`,
    WEAVE_S3_BUCKET: 'weave-test',
    WEAVE_S3_ACCESS_KEY: S3_KEYS.accessKey,
    WEAVE_S3_SECRET_KEY: S3_KEYS.secretKey,
  });
  const conn = createConnections(config);
  await runMigrations(conn.pool);
  await seed(createDb(conn.pool), { messages: 400 });
  const logger = createLogger('api', 'silent');
  const ctx = { config, connections: conn, version: 'test', logger };
  const app = await createApiApp(ctx);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  const gateway = await createGatewayServer({ ...ctx, logger: createLogger('gateway', 'silent') });
  await new Promise<void>((r) => gateway.server.listen(0, '127.0.0.1', r));
  const port = (gateway.server.address() as AddressInfo).port;
  const worker = createJobRunner({ ...ctx, logger: createLogger('worker', 'silent') });
  // S3 게이트웨이가 뜰 때까지 버킷 만들기를 다시 시도한다
  for (let i = 0; ; i++) {
    try {
      await worker.storage.ensureBucket([ORIGIN]);
      break;
    } catch (err) {
      if (i > 60) throw err;
      await sleep(500);
    }
  }
  worker.runner.start();
  return {
    config,
    conn,
    app,
    gateway,
    gatewayUrl: `ws://127.0.0.1:${port}/ws`,
    jobs: worker.runner,
    mail: worker.mail as MemoryMailProvider,
    push: worker.push as MemoryPushProvider,
    storage: worker.storage,
    async close() {
      await worker.runner.stop();
      await gateway.close();
      await app.close();
      await conn.close();
      await Promise.all([(pg.container as StartedTestContainer).stop(), redis.stop(), s3.stop()]);
    },
  };
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT';
export interface Res<T = any> {
  status: number;
  body: T;
  headers: Record<string, string | number | string[] | undefined>;
  cookies: Array<{ name: string; value: string }>;
}

export function client(h: Harness, token?: string, cookie?: string) {
  return async <T = any>(method: Method, url: string, payload?: unknown): Promise<Res<T>> => {
    const r = await h.app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method,
        url: `/api/v1${url}`,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(cookie ? { cookie } : {}),
        },
        ...(payload !== undefined ? { payload: payload as object } : {}),
      });
    return {
      status: r.statusCode,
      body: r.body ? (r.json() as T) : (undefined as T),
      headers: r.headers,
      cookies: r.cookies as Res['cookies'],
    };
  };
}

export interface Session {
  token: string;
  userId: string;
  refreshCookie: string;
  api: ReturnType<typeof client>;
}

export async function login(h: Harness, handle: string, password = PASSWORD): Promise<Session> {
  const r = await client(h)('POST', '/auth/login', { email: `${handle}@sae-a.test`, password });
  if (r.status !== 200)
    throw new Error(`login ${handle} failed: ${r.status} ${JSON.stringify(r.body)}`);
  const rt = r.cookies.find((c) => c.name === 'weave_rt')!;
  return {
    token: r.body.accessToken,
    userId: r.body.user.id,
    refreshCookie: `weave_rt=${rt.value}`,
    api: client(h, r.body.accessToken),
  };
}

export const doc = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

/** 테스트용 WS 클라이언트: 받은 프레임을 모아 두고 조건을 기다린다 */
export async function connectWs(h: Harness, s: Session, cursors: Record<string, number> = {}) {
  const t = await s.api('POST', '/realtime/ticket');
  const ws = new WebSocket(`${h.gatewayUrl}?ticket=${t.body.ticket}`, {
    headers: { origin: ORIGIN },
  });
  const frames: any[] = [];
  const waiters: Array<() => void> = [];
  ws.on('message', (d) => {
    frames.push(JSON.parse(d.toString()));
    waiters.splice(0).forEach((w) => w());
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  ws.send(JSON.stringify({ t: 'subscribe', cursors }));
  const waitFor = async <T = any>(pred: (f: any) => boolean, timeoutMs = 3_000): Promise<T> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const hit = frames.find(pred);
      if (hit) return hit;
      if (Date.now() > deadline)
        throw new Error(
          `frame not received in ${timeoutMs}ms. got: ${frames.map((f) => f.type ?? f.t).join(', ')}`,
        );
      await new Promise<void>((r) => {
        waiters.push(r);
        setTimeout(r, 50);
      });
    }
  };
  await waitFor((f) => f.t === 'ready');
  const events = () => frames.filter((f) => f.t === 'event');
  const closed = new Promise<number>((r) => ws.once('close', (code) => r(code)));
  return { ws, frames, events, waitFor, closed, close: () => ws.close() };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 쓰기 경로 사용자별 한도(채널 생성, 티켓 발급…)를 비운다. 한도 자체는 따로 검증하므로
 * 다른 테스트는 각 테스트 전에 비우고 시작한다
 */
export async function resetWriteLimits(h: Harness) {
  for (const scope of Object.keys(WRITE_LIMITS)) {
    const keys = await h.conn.redis.keys(`rl:${scope}:*`);
    if (keys.length) await h.conn.redis.del(...keys);
  }
}

/** 커밋된 jobs(알림 대상 계산 등)가 모두 처리될 때까지 기다린다 */
export async function waitForJobs(h: Harness, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { rows } = await h.conn.pool.query(
      'SELECT count(*)::int AS n FROM jobs WHERE run_at <= now() AND dead_at IS NULL',
    );
    if (rows[0].n === 0 && h.jobs.idle) return;
    if (Date.now() > deadline) throw new Error(`jobs not drained: ${rows[0].n} left`);
    await sleep(30);
  }
}
