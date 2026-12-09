import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, oneOf, tstz } from './_columns.js';
import { workspaces } from './workspaces.js';

// 05 §3.7 실시간 이벤트.
// events 테이블은 일 단위 파티션이라 Drizzle Kit이 만들 수 없다. 0002 SQL 마이그레이션에서 만들고,
// 쿼리용 정의는 events.ts(Drizzle Kit 대상에서 제외)에 둔다.

export const workspaceEventCounters = pgTable('workspace_event_counters', {
  workspaceId: uuid()
    .primaryKey()
    .references(() => workspaces.id),
  lastSeq: bigint({ mode: 'number' }).notNull().default(0),
});

export const JOB_KINDS = [
  'notify.message',
  'notify.reaction',
  'mail.invite',
  /** FILE-02/06 실제 형식 판별·썸네일 */
  'file.process',
  /** AUTH-06 정사각형 32/72/192 */
  'avatar.process',
  /** NOTI-06 15분 뒤에도 안 읽었으면 이메일 (run_at을 미래로 넣는다) */
  'notify.email',
  /** NOTI-04 Web Push 한 구독에 한 건 (작업 트랜잭션 밖에서 보낸다) */
  'notify.push',
  /** WS-05 워크스페이스 아이콘 정사각형 32/72/192 */
  'workspace_icon.process',
] as const;
export type JobKind = (typeof JOB_KINDS)[number];

/**
 * 05 §3.8 작업 아웃박스. 도메인 쓰기와 **같은 트랜잭션**에 넣어서 커밋되면 반드시 처리된다(유실 없음).
 * Worker가 `FOR UPDATE SKIP LOCKED`로 가져가 처리하고 지운다. 실패하면 attempts를 올리고 run_at을 늦춘다.
 * (BullMQ 대신. 04 §8.7 보정 참고)
 */
export const jobs = pgTable(
  'jobs',
  {
    id: id(),
    /** 사용자 단위 작업(avatar.process)은 NULL */
    workspaceId: uuid(),
    kind: text().$type<JobKind>().notNull(),
    payload: jsonb().notNull(),
    runAt: tstz().notNull().defaultNow(),
    attempts: integer().notNull().default(0),
    lastError: text(),
    /** 최대 시도(5회)를 넘겨 포기한 작업. 처리기는 건너뛰고, 민감한 payload 값(token)은 지운다 */
    deadAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [
    index('jobs_due').on(t.runAt),
    check('jobs_kind', sql.raw(`kind IN (${oneOf(JOB_KINDS)})`)),
  ],
);
