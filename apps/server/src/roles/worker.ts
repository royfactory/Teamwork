import { createMailProvider } from '@weave/providers';
import { cleanupSlugHistory } from '../modules/workspaces/workspace.repo.js';
import { sql } from 'drizzle-orm';
import { createPush, createSearch, createStorage } from '../common/infra/providers.js';
import { cleanupExpiredAuth, purgeDeletedMessages, withCronLock } from '../jobs/retention.js';
import { lifecycle } from '../common/infra/lifecycle.js';
import {
  announceDndTransitions,
  cleanupActivities,
  cleanupFiles,
  expireStatuses,
} from '../jobs/cron.js';
import { configureAvatarUrls } from '../modules/users/avatar-url.js';
import { createJobHandlers } from '../jobs/handlers.js';
import { JobRunner } from '../jobs/runner.js';
import { createServer, type Server } from 'node:http';
import { handleOpsRequest } from '../common/infra/ops-http.js';
import { cronFailures, eventsRepublished, Gauge, registry } from '../common/metrics/metrics.js';
import { dependencyChecks, readinessProbe, runHealthChecks } from '../modules/health/health.js';
import { Publisher } from '../realtime/publisher/publisher.js';
import { republishMissing } from '../realtime/publisher/republisher.js';
import { loggableError } from '../common/errors/loggable.js';
import type { RoleContext } from './context.js';

/** jobs 아웃박스 처리기를 만든다 (Worker 역할과 통합 테스트가 같이 쓴다) */
export function createJobRunner({ config, connections, logger }: RoleContext) {
  const mail = createMailProvider({
    driver: config.WEAVE_MAIL_DRIVER,
    smtpUrl: config.WEAVE_SMTP_URL,
    from: config.WEAVE_MAIL_FROM,
  });
  const publisher = new Publisher(connections.db, connections);
  const storage = createStorage(config);
  const push = createPush(config);
  configureAvatarUrls(config.WEAVE_PUBLIC_API_URL, config.WEAVE_JWT_SECRET);
  const runner = new JobRunner({
    db: connections.db,
    publisher,
    blocking: connections.redis.duplicate(),
    redis: connections.redis,
    handlers: createJobHandlers({
      db: connections.db,
      redis: connections.redis,
      mail,
      storage,
      push,
      webOrigin: config.WEAVE_WEB_ORIGIN,
      unsubscribeSecret: config.WEAVE_EMAIL_UNSUBSCRIBE_SECRET,
    }),
    logger,
  });
  return { runner, mail, publisher, storage, push };
}

// 04 §8.7: jobs 아웃박스(알림 대상 계산, 초대 메일) + 주기 작업
export async function startWorker(ctx: RoleContext) {
  const { connections, version, logger } = ctx;
  const health = await runHealthChecks('worker', version, dependencyChecks(connections));
  if (health.status !== 'ok')
    logger.warn({ checks: health.checks }, 'worker dependencies degraded');

  const { runner, mail, publisher, storage } = createJobRunner(ctx);
  const search = createSearch(ctx.config, connections);
  runner.start();

  // 실행 중인 주기 작업 (종료할 때 끝나기를 기다린다)
  const inFlight = new Set<Promise<void>>();
  let stopping = false;
  /** 종료 중이면 true. 오래 도는 주기 작업이 배치 사이에서 확인한다 */
  const shouldStop = () => stopping || lifecycle.draining;
  const every = (ms: number, name: string, fn: () => Promise<unknown>) => {
    let running = false;
    return setInterval(() => {
      if (running || stopping) return;
      running = true;
      const p = (async () => {
        try {
          await fn();
        } catch (err) {
          cronFailures.inc({ task: name });
          logger.error({ err: loggableError(err), job: name }, 'job failed');
        } finally {
          running = false;
        }
      })();
      inFlight.add(p);
      void p.finally(() => inFlight.delete(p));
    }, ms);
  };
  const timers = [
    // PUBLISH가 빠진 이벤트 다시 보내기 (§7.4)
    every(1_000, 'republish', async () => {
      const n = await republishMissing(connections.db, connections.redis);
      if (n > 0) {
        eventsRepublished.inc({}, n);
        logger.warn({ n }, 'republished events');
      }
    }),
    // events 일 단위 파티션 미리 만들기 / 오래된 것 지우기 (05 §3.7)
    every(60 * 60_000, 'event-partitions', async () => {
      await connections.db.execute(sql`SELECT weave_ensure_event_partitions(2)`);
      await connections.db.execute(sql`SELECT weave_drop_old_event_partitions(3)`);
    }),
    // PRES-03 상태 메시지 만료 (1분)
    every(60_000, 'status-expiry', () => expireStatuses(publisher)),
    // NOTI-05 방해금지 시작·끝 알림 (1분)
    every(60_000, 'dnd-transitions', () =>
      announceDndTransitions(publisher, connections.db, connections.redis),
    ),
    // FILE-01/05 미첨부·삭제 파일 스토리지 정리 (1시간)
    every(60 * 60_000, 'file-cleanup', () => cleanupFiles(connections.db, storage)),
    // NOTI-02 90일 지난 Activity 정리 (1시간)
    every(60 * 60_000, 'activity-cleanup', () => cleanupActivities(connections.db)),
    // WS-05 30일 지난 slug 이력 정리 (1시간)
    every(60 * 60_000, 'slug-history-cleanup', () => cleanupSlugHistory(connections.db)),
    // MSG-06 · 03 §17 Q3 지운 지 30일 지난 메시지 본문 지우기 (1시간, Worker 하나만, 배치 500 × 최대 20)
    every(60 * 60_000, 'deleted-message-purge', async () => {
      const r = await withCronLock(connections.pool, 'deleted-message-purge', () =>
        purgeDeletedMessages(connections.db, { search, shouldStop }),
      );
      if (r && r.messages > 0) logger.info({ job: 'deleted-message-purge', ...r }, 'retention');
    }),
    // WS-03 · AUTH-05 만료·폐기된 초대(30일)·세션·auth_tokens(7일) 정리 (1시간, Worker 하나만)
    every(60 * 60_000, 'expired-auth-cleanup', async () => {
      const r = await withCronLock(connections.pool, 'expired-auth-cleanup', () =>
        cleanupExpiredAuth(connections.db, { shouldStop }),
      );
      if (r && Object.values(r).some((n) => n > 0))
        logger.info({ job: 'expired-auth-cleanup', ...r }, 'retention');
    }),
  ];
  await connections.db.execute(sql`SELECT weave_ensure_event_partitions(2)`);
  registerJobGauges(ctx);
  const ops = await startWorkerOpsServer(ctx, storage);
  logger.info('worker ready');
  // 09 §3 worker 종료: 주기 작업 멈춤 → 지금 작업 끝내기(잠금 반환) → 메일 연결·운영 포트 닫기
  return async () => {
    stopping = true;
    timers.forEach(clearInterval);
    await Promise.allSettled([runner.stop(), ...inFlight]);
    await mail.close();
    if (ops) await new Promise<void>((r) => ops.close(() => r()));
  };
}

/** 09 §5 작업 큐 적체(kind별 지금 실행할 수 있는 작업 수, 가장 오래 기다린 시간)와 포기한(dead) 작업 수 */
export function registerJobGauges({ connections }: Pick<RoleContext, 'connections'>) {
  const backlog = async () =>
    (
      await connections.pool.query<{ kind: string; ready: number; dead: number; age: number }>(`
        SELECT kind,
               count(*) FILTER (WHERE dead_at IS NULL AND run_at <= now())::int AS ready,
               count(*) FILTER (WHERE dead_at IS NOT NULL)::int AS dead,
               COALESCE(EXTRACT(EPOCH FROM now() - min(run_at) FILTER (WHERE dead_at IS NULL AND run_at <= now())), 0)::float AS age
          FROM jobs GROUP BY kind`)
    ).rows;
  registry.replace(
    new Gauge(
      'weave_jobs_backlog',
      '지금 실행할 수 있는데 아직 처리하지 않은 작업 수 (kind)',
      async () => (await backlog()).map((r) => [{ kind: r.kind }, r.ready]),
    ),
  );
  registry.replace(
    new Gauge(
      'weave_jobs_oldest_age_seconds',
      '실행할 수 있는 작업 중 가장 오래 기다린 시간 (kind)',
      async () => (await backlog()).map((r) => [{ kind: r.kind }, r.age]),
    ),
  );
  registry.replace(
    new Gauge('weave_jobs_dead', '5번 실패해 포기한 작업 수 (kind). 0이 아니면 확인', async () =>
      (await backlog()).map((r) => [{ kind: r.kind }, r.dead]),
    ),
  );
}

/**
 * 09 §3 Worker 운영 포트 (WEAVE_WORKER_PORT, 0이면 끔): /health, /health/ready, /metrics.
 * 운영에서는 포트를 못 열면 기동 실패. 개발에서는 경고만(같은 VM의 다른 인스턴스와 포트가 겹칠 수 있다)
 */
async function startWorkerOpsServer(
  { config, connections, version, logger }: RoleContext,
  storage: ReturnType<typeof createStorage>,
): Promise<Server | undefined> {
  const port = config.WEAVE_WORKER_PORT;
  if (port === 0) return undefined;
  const ready = readinessProbe('worker', version, connections, storage);
  const server = createServer(async (req, res) => {
    const handled = await handleOpsRequest(req, res, {
      role: 'worker',
      version,
      ready,
      metricsToken: config.WEAVE_METRICS_TOKEN,
    }).catch(() => false);
    if (!handled && !res.headersSent) res.writeHead(404).end();
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, config.WEAVE_OPS_HOST, () => {
        server.off('error', reject);
        resolve();
      });
    });
  } catch (err) {
    if (config.NODE_ENV === 'production') throw err;
    logger.warn({ err: loggableError(err), port }, 'worker ops port unavailable (dev: skipped)');
    return undefined;
  }
  logger.info({ port, host: config.WEAVE_OPS_HOST }, 'worker ops listening');
  return server;
}
