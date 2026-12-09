import { EventEmitter } from 'node:events';
import { JOB_KINDS, jobs, type Database, type JobKind } from '@weave/db';
import { and, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { Tx } from '../common/db/tx.js';
import { loggableError } from '../common/errors/loggable.js';
import type { Logger } from '../common/infra/logger.js';
import { jobDuration, jobsFailed, jobsProcessed } from '../common/metrics/metrics.js';
import {
  JOBS_WAKE_KEY,
  type EventBuffer,
  type Publisher,
} from '../realtime/publisher/publisher.js';

export type JobRow = typeof jobs.$inferSelect;
/** 트랜잭션 처리기: 작업 행을 지우는 것과 같은 트랜잭션에서 돈다 → 커밋되면 정확히 한 번 반영된다 */
export type JobHandler = (tx: Tx, events: EventBuffer, job: JobRow) => Promise<void>;
/**
 * 외부 처리기: 바깥 네트워크(Web Push 등)처럼 오래 막힐 수 있는 일. 트랜잭션 밖에서 돈다 — **임대(lease)** 방식 (04 §8.7):
 * 1) 짧은 트랜잭션에서 행을 잠그고 `run_at = now() + 임대 시간`, `attempts + 1`로 바꿔 커밋(다른 Worker에게 안 보인다)
 * 2) 처리 3) 성공하면 Redis 완료 표시(`job-sent:{id}`)를 남기고 행을 지운다. 예외면 재시도 일정으로 바꾼다
 * Worker가 2~3 사이에 죽으면 임대가 끝난 뒤 행이 다시 보여 다른 Worker가 처리한다(**최소 한 번**). 완료 표시가 있으면
 * 다시 보내지 않고 행만 지운다 → 중복은 "보낸 직후 표시를 남기기 전에 죽은" 경우뿐이다. 임대로 되돌아온 횟수도 시도로 센다
 */
export interface ExternalJobHandler {
  external: true;
  run(job: JobRow): Promise<void>;
}
export type AnyJobHandler = JobHandler | ExternalJobHandler;

export interface JobLane {
  name: string;
  /** 이 레인이 가져갈 종류 */
  kinds: readonly JobKind[];
  /** 동시에 처리할 수 (같은 레인 안에서) */
  concurrency: number;
}

/** 종류별로 레인을 나눈다: 한 종류가 막혀도(푸시 서비스 장애, 큰 이미지) 다른 작업은 계속 돈다 */
export const DEFAULT_LANES: JobLane[] = [
  { name: 'push', kinds: ['notify.push'], concurrency: 4 },
  { name: 'mail', kinds: ['mail.invite', 'notify.email'], concurrency: 2 },
  {
    name: 'files',
    kinds: ['file.process', 'avatar.process', 'workspace_icon.process'],
    concurrency: 2,
  },
  { name: 'notify', kinds: ['notify.message', 'notify.reaction'], concurrency: 2 },
];

export const MAX_JOB_ATTEMPTS = 5;
/** 외부 처리기 임대 시간. 처리기 전체 제한 시간(Web Push 5초 등)보다 넉넉히 길게 */
export const EXTERNAL_LEASE_SEC = 60;
/** 외부 작업 완료 표시 (중복 발송 방지). 임대 시간보다 길게 남긴다 */
export const jobSentKey = (id: string) => `job-sent:${id}`;
const JOB_SENT_TTL_SEC = 3_600;
/** 외부 처리기가 바깥 시스템에 넘긴 직후 부른다 (실패해도 계속: 중복 가능성만 남는다) */
export async function markJobSent(redis: Redis, id: string): Promise<void> {
  await redis.set(jobSentKey(id), '1', 'EX', JOB_SENT_TTL_SEC).catch(() => {});
}

const isExternal = (h: AnyJobHandler): h is ExternalJobHandler =>
  (h as ExternalJobHandler).external === true;

/**
 * jobs 아웃박스 처리기 (Worker 역할, 04 §8.7).
 * - 트랜잭션 처리기: 행 잠금(SKIP LOCKED) → 처리 → 행 삭제 → 이벤트 기록 → 커밋 → PUBLISH
 * - 외부 처리기: 행을 꺼내 커밋한 뒤 트랜잭션 밖에서 처리
 * - 실패하면 attempts를 올려 지수적으로 늦춘다. 5번 실패하면 dead_at을 채워 더 처리하지 않고(payload의 token 삭제) 오류 로그를 남긴다
 * - API는 커밋 후 `jobs:wake`에 넣어 바로 깨우고, 놓쳐도 1초마다 다시 확인한다
 */
export class JobRunner {
  private stopped = false;
  private busy = 0;
  private loops: Promise<void>[] = [];
  private readonly wake = new EventEmitter();
  private readonly lanes: JobLane[];

  constructor(
    private readonly o: {
      db: Database;
      publisher: Publisher;
      /** BRPOP 전용 연결 (다른 명령과 같이 쓰면 막힌다) */
      blocking: Redis;
      /** 외부 작업 완료 표시용 일반 연결. 없으면 표시 없이(중복 가능성이 조금 커진다) */
      redis?: Redis;
      /** 외부 처리기 임대 시간(초). 기본 EXTERNAL_LEASE_SEC */
      leaseSec?: number;
      handlers: Record<JobKind, AnyJobHandler>;
      logger: Logger;
      pollSec?: number;
      lanes?: JobLane[];
    },
  ) {
    this.wake.setMaxListeners(100);
    const lanes = o.lanes ?? DEFAULT_LANES;
    const covered = new Set(lanes.flatMap((l) => l.kinds));
    const rest = JOB_KINDS.filter((k) => !covered.has(k));
    this.lanes = rest.length ? [...lanes, { name: 'rest', kinds: rest, concurrency: 1 }] : lanes;
  }

  start() {
    // 깨우기 신호 하나를 모든 레인에 나눠 준다
    this.loops.push(
      (async () => {
        while (!this.stopped) {
          try {
            await this.o.blocking.brpop(JOBS_WAKE_KEY, this.o.pollSec ?? 1);
            this.wake.emit('wake');
          } catch {
            if (this.stopped) break;
            await new Promise((r) => setTimeout(r, 500));
          }
        }
      })(),
    );
    for (const lane of this.lanes)
      for (let i = 0; i < lane.concurrency; i++) this.loops.push(this.laneLoop(lane));
  }

  private waitForWake(ms: number) {
    return new Promise<void>((resolve) => {
      const t = setTimeout(done, ms);
      function done() {
        clearTimeout(t);
        resolve();
      }
      this.wake.once('wake', done);
    });
  }

  private async laneLoop(lane: JobLane) {
    while (!this.stopped) {
      try {
        if (await this.runOnce(lane.kinds)) continue;
        await this.waitForWake((this.o.pollSec ?? 1) * 1000);
      } catch (err) {
        if (this.stopped) break;
        this.o.logger.error({ err: loggableError(err), lane: lane.name }, 'job loop error');
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  }

  /**
   * 09 §3 worker 종료: 새 작업을 가져가지 않고, 지금 처리 중인 작업은 끝까지 한다(트랜잭션 커밋 → 행 잠금 해제).
   * 제한 시간(main.ts WEAVE_SHUTDOWN_TIMEOUT_MS)을 넘겨 강제 종료되면 연결이 끊기며 롤백되어 잠금이 풀리고,
   * 행은 그대로 남아 다른 Worker가 다시 가져간다
   */
  async stop() {
    this.stopped = true;
    this.wake.emit('wake');
    this.o.blocking.disconnect();
    await Promise.allSettled(this.loops);
  }

  get idle() {
    return this.busy === 0;
  }

  /** 처리할 작업이 있었으면 true. kinds를 주면 그 종류만 */
  async runOnce(kinds: readonly JobKind[] = JOB_KINDS): Promise<boolean> {
    let claimed: JobRow | undefined;
    let external: ExternalJobHandler | undefined;
    const started = performance.now();
    this.busy++;
    try {
      const { result } = await this.o.publisher.run(async (tx, events) => {
        const [job] = await tx
          .select()
          .from(jobs)
          .where(
            and(lte(jobs.runAt, sql`now()`), isNull(jobs.deadAt), inArray(jobs.kind, [...kinds])),
          )
          .orderBy(jobs.runAt)
          .limit(1)
          .for('update', { skipLocked: true });
        if (!job) return false;
        claimed = job;
        const h = this.o.handlers[job.kind];
        if (isExternal(h)) {
          // 임대로 몇 번이고 되돌아온(처리 중 죽은) 작업은 더 돌리지 않는다
          if (job.attempts >= MAX_JOB_ATTEMPTS) {
            await tx
              .update(jobs)
              .set({ deadAt: new Date(), lastError: 'lease expired too many times' })
              .where(eq(jobs.id, job.id));
            claimed = undefined;
            this.o.logger.error({ jobId: job.id, kind: job.kind }, 'job gave up (dead, lease)');
            return true;
          }
          external = h;
          await tx
            .update(jobs)
            .set({
              runAt: sql`now() + make_interval(secs => ${this.o.leaseSec ?? EXTERNAL_LEASE_SEC})`,
              attempts: job.attempts + 1,
            })
            .where(eq(jobs.id, job.id));
          return true;
        }
        await h(tx, events, job);
        await tx.delete(jobs).where(eq(jobs.id, job.id));
        return true;
      });
      if (external && claimed) await this.runExternal(external, claimed);
      if (claimed) {
        jobsProcessed.inc({ kind: claimed.kind });
        jobDuration.observe({ kind: claimed.kind }, (performance.now() - started) / 1000);
      }
      return result;
    } catch (err) {
      if (!claimed) throw err;
      jobDuration.observe({ kind: claimed.kind }, (performance.now() - started) / 1000);
      // 외부 작업은 임대할 때 attempts를 +1 했다. 그 값이 그대로일 때만 실패를 기록한다 (아래 fail)
      await this.fail(claimed, err, external ? claimed.attempts + 1 : claimed.attempts);
      return true;
    } finally {
      this.busy--;
    }
  }

  /** 임대한 외부 작업: 완료 표시가 있으면 건너뛰고, 성공하면 표시 → 행 삭제 */
  private async runExternal(h: ExternalJobHandler, job: JobRow) {
    const redis = this.o.redis;
    const done = redis ? await redis.exists(jobSentKey(job.id)).catch(() => 0) : 0;
    if (!done) {
      await h.run(job);
      if (redis) await markJobSent(redis, job.id);
    }
    await this.o.db.delete(jobs).where(eq(jobs.id, job.id));
  }

  /**
   * 실패 기록. `heldAttempts`는 지금 이 Worker가 쥔 행의 attempts다. 외부 작업이 임대 시간을 넘겨 다른 Worker가 다시
   * 임대했으면(attempts가 바뀜) 덮어쓰지 않는다 — 그 Worker의 임대 일정·결과를 지우지 않게 (OPS L5)
   */
  private async fail(job: JobRow, err: unknown, heldAttempts: number) {
    const attempts = job.attempts + 1;
    const dead = attempts >= MAX_JOB_ATTEMPTS;
    const delaySec = 2 ** attempts;
    const info = loggableError(err);
    jobsFailed.inc({ kind: job.kind, dead: String(dead) });
    this.o.logger.error(
      { err: info, jobId: job.id, kind: job.kind, attempts },
      dead ? 'job gave up (dead)' : 'job failed, will retry',
    );
    const values = {
      attempts,
      runAt: sql`now() + make_interval(secs => ${delaySec})`,
      lastError: JSON.stringify(info).slice(0, 2000),
      // 포기한 작업은 dead로 옮기고 민감한 값(초대 토큰)은 지운다
      ...(dead
        ? { deadAt: new Date(), payload: sql`${JSON.stringify(job.payload)}::jsonb - 'token'` }
        : {}),
    };
    const updated = await this.o.db
      .update(jobs)
      .set(values)
      .where(and(eq(jobs.id, job.id), eq(jobs.attempts, heldAttempts)))
      .returning({ id: jobs.id });
    if (updated.length === 0)
      this.o.logger.warn({ jobId: job.id, kind: job.kind }, 'job lease lost, failure not recorded');
  }
}
