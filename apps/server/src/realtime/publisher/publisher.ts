import { Inject, Injectable } from '@nestjs/common';
import {
  events as eventsTable,
  jobs as jobsTable,
  workspaceEventCounters,
  type Database,
  type JobKind,
} from '@weave/db';
import type { Audience, EventPayload, EventType } from '@weave/shared';
import { eq, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { CONNECTIONS, DB } from '../../common/infra/tokens.js';
import type { Connections } from '../../common/infra/connections.js';
import type { Tx } from '../../common/db/tx.js';
import { eventPublishDuration, eventPublishFailures } from '../../common/metrics/metrics.js';

export interface PendingEvent {
  wid: string;
  type: EventType;
  audience: Audience;
  data: unknown;
}
export interface RecordedEvent extends PendingEvent {
  seq: number;
  createdAt: Date;
}

export interface PendingJob {
  /** 사용자 단위 작업(avatar.process)은 null */
  wid: string | null;
  kind: JobKind;
  payload: object;
  /** 이 시각 이후에 처리 (NOTI-06 15분 지연). 없으면 바로 */
  runAt?: Date;
}

/**
 * 트랜잭션 안에서 이벤트와 작업을 모은다. 이벤트의 seq 발급과 기록, 작업(jobs 아웃박스) INSERT는
 * 트랜잭션 마지막에 한 번에 한다. 그래서 커밋되면 이벤트와 작업이 함께 남고, 롤백되면 함께 사라진다
 */
export class EventBuffer {
  readonly pending: PendingEvent[] = [];
  readonly jobs: PendingJob[] = [];
  emit<T extends EventType>(wid: string, type: T, audience: Audience, data: EventPayload<T>) {
    this.pending.push({ wid, type, audience, data });
  }
  /** 커밋 후 Worker가 처리할 작업 (알림 대상 계산, 메일 발송 …). API 응답 경로 밖에서 돈다 */
  job(wid: string | null, kind: JobKind, payload: object, opts: { runAt?: Date } = {}) {
    this.jobs.push({ wid, kind, payload, ...(opts.runAt ? { runAt: opts.runAt } : {}) });
  }
}

/** Worker를 깨우는 Redis 리스트. 값은 의미 없다 (작업 자체는 DB jobs에 있다) */
export const JOBS_WAKE_KEY = 'jobs:wake';

/** Redis 채널: 기록된 워크스페이스 이벤트는 모두 ws:{wid} 하나로 보낸다 (Gateway가 seq 연속성을 검사하므로) */
export const workspaceChannel = (wid: string) => `ws:${wid}`;
export const userChannel = (uid: string) => `user:${uid}`;

export function serializeEvent(e: RecordedEvent): string {
  return JSON.stringify({
    wid: e.wid,
    seq: e.seq,
    type: e.type,
    audience: e.audience,
    data: e.data,
  });
}

/**
 * 04 §7.4 이벤트 발행 파이프라인.
 * run(): 도메인 쓰기 → (마지막에) workspace_event_counters 증가 + events INSERT → COMMIT → PUBLISH
 */
@Injectable()
export class Publisher {
  private readonly redis: Redis;
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(CONNECTIONS) conn: Connections,
  ) {
    this.redis = conn.redis;
  }

  async run<T>(
    fn: (tx: Tx, events: EventBuffer) => Promise<T>,
  ): Promise<{ result: T; events: RecordedEvent[] }> {
    const buffer = new EventBuffer();
    const { result, recorded } = await this.db.transaction(async (tx) => {
      const result = await fn(tx, buffer);
      if (buffer.jobs.length > 0)
        await tx.insert(jobsTable).values(
          buffer.jobs.map((j) => ({
            workspaceId: j.wid,
            kind: j.kind,
            payload: j.payload,
            ...(j.runAt ? { runAt: j.runAt } : {}),
          })),
        );
      const recorded = await this.record(tx, buffer.pending);
      return { result, recorded };
    });
    await this.publish(recorded);
    if (buffer.jobs.length > 0) await this.wakeWorker();
    return { result, events: recorded };
  }

  /** 실패해도 괜찮다: Worker는 1초마다 jobs를 다시 확인한다 */
  async wakeWorker(): Promise<void> {
    try {
      await this.redis.multi().lpush(JOBS_WAKE_KEY, '1').ltrim(JOBS_WAKE_KEY, 0, 99).exec();
    } catch {
      /* 다음 폴링에서 처리된다 */
    }
  }

  /** 워크스페이스별로 카운터를 한 번만 올려 행 락 시간을 줄인다. 커밋 순서 = seq 순서 (05 §3.7) */
  private async record(tx: Tx, pending: PendingEvent[]): Promise<RecordedEvent[]> {
    if (pending.length === 0) return [];
    const byWs = new Map<string, PendingEvent[]>();
    for (const e of pending) byWs.set(e.wid, [...(byWs.get(e.wid) ?? []), e]);
    const out: RecordedEvent[] = [];
    const createdAt = new Date();
    for (const [wid, list] of [...byWs].sort(([a], [b]) => a.localeCompare(b))) {
      const [row] = await tx
        .update(workspaceEventCounters)
        .set({ lastSeq: sql`${workspaceEventCounters.lastSeq} + ${list.length}` })
        .where(eq(workspaceEventCounters.workspaceId, wid))
        .returning({ lastSeq: workspaceEventCounters.lastSeq });
      if (!row) throw new Error(`workspace_event_counters 행이 없습니다: ${wid}`);
      const first = row.lastSeq - list.length + 1;
      list.forEach((e, i) => out.push({ ...e, seq: first + i, createdAt }));
    }
    await tx.insert(eventsTable).values(
      out.map((e) => ({
        workspaceId: e.wid,
        seq: e.seq,
        createdAt: e.createdAt,
        type: e.type,
        audienceKind: e.audience.kind,
        audienceId:
          e.audience.kind === 'channel'
            ? e.audience.channelId
            : e.audience.kind === 'user'
              ? e.audience.userId
              : null,
        payload: e.data as object,
      })),
    );
    return out;
  }

  /** 커밋 후 발행. 실패해도 Gateway 구멍 보충과 Worker 재발행이 메운다 */
  async publish(recorded: RecordedEvent[]): Promise<void> {
    if (recorded.length === 0) return;
    // 09 §5 이벤트 발행 지연: 커밋 직후 → PUBLISH 완료
    const started = performance.now();
    try {
      const pipe = this.redis.pipeline();
      for (const e of recorded) pipe.publish(workspaceChannel(e.wid), serializeEvent(e));
      await pipe.exec();
      eventPublishDuration.observe({}, (performance.now() - started) / 1000);
      void this.markPublished(recorded).catch(() => {});
    } catch {
      eventPublishFailures.inc({}, recorded.length);
      /* Worker republisher가 published_at IS NULL 인 이벤트를 다시 보낸다 */
    }
  }

  private async markPublished(recorded: RecordedEvent[]) {
    const keys = recorded.map((e) => sql`(${e.wid}::uuid, ${e.seq}::bigint)`);
    await this.db.execute(
      sql`UPDATE events SET published_at = now() WHERE (workspace_id, seq) IN (${sql.join(keys, sql`, `)}) AND published_at IS NULL`,
    );
  }

  /** 워크스페이스에 속하지 않는 개인 신호 (기록하지 않음): session.revoked */
  async signalUser(userId: string, payload: Record<string, unknown>) {
    await this.redis.publish(userChannel(userId), JSON.stringify(payload));
  }
}
