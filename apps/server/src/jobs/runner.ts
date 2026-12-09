import { EventEmitter } from 'node:events';
import { JOB_KINDS, jobs, type Database, type JobKind } from '@weave/db';
import { and, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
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
/** 트랜잭션 처리기: 작업 행을 지우는 것과 같은 트랜잭션에서 돈다 → 커밋되면 정확히 한 번 반영된다 */
export type JobHandler = (tx: Tx, events: EventBuffer, job: JobRow) => Promise<void>;
/**
 * 외부 처리기: 바깥 네트워크(Web Push 등)처럼 오래 막힐 수 있는 일. 행을 먼저 꺼내(삭제·커밋) 트랜잭션 밖에서 돈다.
 * 실패하면 다시 넣는다(최소 한 번 시도, 중복 가능)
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
        if (isExternal(h)) external = h;
        else await h(tx, events, job);
        await tx.delete(jobs).where(eq(jobs.id, job.id));
        return true;
      });
      if (external && claimed) await external.run(claimed);
      return result;
    } catch (err) {
      if (!claimed) throw err;
      await this.fail(claimed, err, !!external);
      return true;
    } finally {
      this.busy--;
    }
  }

  private async fail(job: JobRow, err: unknown, reinsert: boolean) {
    const attempts = job.attempts + 1;
    const dead = attempts >= MAX_JOB_ATTEMPTS;
    const delaySec = 2 ** attempts;
    const info = loggableError(err);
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
    if (reinsert)
      await this.o.db.insert(jobs).values({
        id: job.id,
        workspaceId: job.workspaceId,
        kind: job.kind,
        payload: job.payload,
        createdAt: job.createdAt,
        ...values,
      } as unknown as typeof jobs.$inferInsert);
    else await this.o.db.update(jobs).set(values).where(eq(jobs.id, job.id));
  }
}
