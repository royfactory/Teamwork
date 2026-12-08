import { jobs, type Database, type JobKind } from '@weave/db';
import { and, eq, isNull, lte, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { Tx } from '../common/db/tx.js';
import { loggableError } from '../common/errors/loggable.js';
import type { Logger } from '../common/infra/logger.js';
import {
  JOBS_WAKE_KEY,
  type EventBuffer,
  type Publisher,
} from '../realtime/publisher/publisher.js';

export type JobRow = typeof jobs.$inferSelect;
/** 작업 처리기. 작업 행을 지우는 것과 같은 트랜잭션에서 돈다 → 커밋되면 정확히 한 번 반영된다 */
export type JobHandler = (tx: Tx, events: EventBuffer, job: JobRow) => Promise<void>;

export const MAX_JOB_ATTEMPTS = 5;

/**
 * jobs 아웃박스 처리기 (Worker 역할, 04 §8.7).
 * - 작업 하나 = 트랜잭션 하나: 행 잠금(SKIP LOCKED) → 처리 → 행 삭제 → 이벤트 기록 → 커밋 → PUBLISH
 * - 실패하면 롤백하고 attempts를 올려 지수적으로 늦춘다. 5번 실패하면 dead_at을 채워 더 처리하지 않고(payload의 token 삭제) 오류 로그를 남긴다
 * - API는 커밋 후 `jobs:wake`에 넣어 바로 깨우고, 놓쳐도 1초마다 다시 확인한다
 */
export class JobRunner {
  private stopped = false;
  private busy = false;
  private loop?: Promise<void>;

  constructor(
    private readonly o: {
      db: Database;
      publisher: Publisher;
      /** BRPOP 전용 연결 (다른 명령과 같이 쓰면 막힌다) */
      blocking: Redis;
      handlers: Record<JobKind, JobHandler>;
      logger: Logger;
      pollSec?: number;
    },
  ) {}

  start() {
    this.loop = (async () => {
      while (!this.stopped) {
        try {
          if (await this.runOnce()) continue;
          await this.o.blocking.brpop(JOBS_WAKE_KEY, this.o.pollSec ?? 1);
        } catch (err) {
          if (this.stopped) break;
          this.o.logger.error({ err: loggableError(err) }, 'job loop error');
          await new Promise((r) => setTimeout(r, 500));
        }
      }
    })();
  }

  async stop() {
    this.stopped = true;
    this.o.blocking.disconnect();
    await this.loop?.catch(() => {});
  }

  get idle() {
    return !this.busy;
  }

  /** 처리할 작업이 있었으면 true */
  async runOnce(): Promise<boolean> {
    let claimed: JobRow | undefined;
    this.busy = true;
    try {
      const { result } = await this.o.publisher.run(async (tx, events) => {
        const [job] = await tx
          .select()
          .from(jobs)
          .where(and(lte(jobs.runAt, sql`now()`), isNull(jobs.deadAt)))
          .orderBy(jobs.runAt)
          .limit(1)
          .for('update', { skipLocked: true });
        if (!job) return false;
        claimed = job;
        await this.o.handlers[job.kind](tx, events, job);
        await tx.delete(jobs).where(eq(jobs.id, job.id));
        return true;
      });
      return result;
    } catch (err) {
      if (!claimed) throw err;
      const attempts = claimed.attempts + 1;
      const dead = attempts >= MAX_JOB_ATTEMPTS;
      const delaySec = 2 ** attempts;
      const info = loggableError(err);
      this.o.logger.error(
        { err: info, jobId: claimed.id, kind: claimed.kind, attempts },
        dead ? 'job gave up (dead)' : 'job failed, will retry',
      );
      await this.o.db
        .update(jobs)
        .set({
          attempts,
          runAt: sql`now() + make_interval(secs => ${delaySec})`,
          lastError: JSON.stringify(info).slice(0, 2000),
          // 포기한 작업은 dead로 옮기고 민감한 값(초대 토큰)은 지운다
          ...(dead ? { deadAt: new Date(), payload: sql`${jobs.payload} - 'token'` } : {}),
        })
        .where(eq(jobs.id, claimed.id));
      return true;
    } finally {
      this.busy = false;
    }
  }
}
