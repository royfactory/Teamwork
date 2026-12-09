import { createMailProvider } from '@weave/providers';
import { cleanupSlugHistory } from '../modules/workspaces/workspace.repo.js';
import { sql } from 'drizzle-orm';
import { createPush, createStorage } from '../common/infra/providers.js';
import {
  announceDndTransitions,
  cleanupActivities,
  cleanupFiles,
  expireStatuses,
} from '../jobs/cron.js';
import { configureAvatarUrls } from '../modules/users/avatar-url.js';
import { createJobHandlers } from '../jobs/handlers.js';
import { JobRunner } from '../jobs/runner.js';
import { dependencyChecks, runHealthChecks } from '../modules/health/health.js';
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
  runner.start();

  const every = (ms: number, name: string, fn: () => Promise<unknown>) => {
    let running = false;
    return setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await fn();
      } catch (err) {
        logger.error({ err: loggableError(err), job: name }, 'job failed');
      } finally {
        running = false;
      }
    }, ms);
  };
  const timers = [
    // PUBLISH가 빠진 이벤트 다시 보내기 (§7.4)
    every(1_000, 'republish', async () => {
      const n = await republishMissing(connections.db, connections.redis);
      if (n > 0) logger.warn({ n }, 'republished events');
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
  ];
  await connections.db.execute(sql`SELECT weave_ensure_event_partitions(2)`);
  logger.info('worker ready');
  return async () => {
    timers.forEach(clearInterval);
    await runner.stop();
    await mail.close();
  };
}
