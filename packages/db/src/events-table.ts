import { bigint, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// 쿼리 전용 정의. 테이블은 migrations/0002 SQL에서 PARTITION BY RANGE (created_at)로 만든다.
// drizzle.config.ts의 schema 대상에 포함하지 않는다 (Drizzle Kit이 일반 테이블로 만들려고 하기 때문).
export const AUDIENCE_KINDS = ['workspace', 'channel', 'user'] as const;

export const events = pgTable('events', {
  workspaceId: uuid().notNull(),
  seq: bigint({ mode: 'number' }).notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  type: text().notNull(),
  audienceKind: text().$type<(typeof AUDIENCE_KINDS)[number]>().notNull(),
  audienceId: uuid(),
  payload: jsonb().notNull(),
  publishedAt: timestamp({ withTimezone: true }),
});
