import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './accounts.js';
import { channels } from './channels.js';
import { messages } from './messages.js';
import { createdAt, id, oneOf, tstz, updatedAt } from './_columns.js';

// 05 §3.5 스레드 / 알림, §3.6 개인 데이터

export const threadFollowers = pgTable(
  'thread_followers',
  {
    threadRootId: uuid()
      .notNull()
      .references(() => messages.id),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    workspaceId: uuid().notNull(),
    following: boolean().notNull().default(true),
    lastReadReplySeq: bigint({ mode: 'number' }).notNull().default(0),
    lastReplyAt: tstz(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.threadRootId, t.userId] }),
    index('thread_followers_mine')
      .on(t.workspaceId, t.userId, t.lastReplyAt.desc())
      .where(sql`${t.following}`),
  ],
);

export const mentionInbox = pgTable(
  'mention_inbox',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id),
    messageId: uuid()
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    workspaceId: uuid().notNull(),
    channelId: uuid()
      .notNull()
      .references(() => channels.id),
    seq: bigint({ mode: 'number' }).notNull(),
    threadRootId: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.messageId] }),
    index('mention_inbox_by_channel').on(t.userId, t.workspaceId, t.channelId),
  ],
);

export const ACTIVITY_KINDS = ['mention', 'channel_mention', 'reaction', 'thread_reply'] as const;

export const activities = pgTable(
  'activities',
  {
    id: id(),
    workspaceId: uuid().notNull(),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    kind: text().$type<(typeof ACTIVITY_KINDS)[number]>().notNull(),
    messageId: uuid()
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    /** 메시지의 대화방 / 스레드 루트 (필터·이동·권한 확인을 조인 없이). 0004 이전 행은 0005에서 채운다 */
    channelId: uuid().references(() => channels.id),
    threadRootId: uuid(),
    actorId: uuid().references(() => users.id),
    /** NOTI-02 리액션 1시간 묶음: 묶인 사람 수와 앞쪽 최대 10명 */
    actorCount: integer().notNull().default(1),
    actorIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    emoji: text(),
    readAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [
    check('activities_actor_count', sql`${t.actorCount} >= 1`),
    check('activities_actor_ids_max', sql`cardinality(${t.actorIds}) <= 10`),
    index('activities_feed').on(t.userId, t.workspaceId, t.createdAt.desc()),
    index('activities_unread')
      .on(t.userId, t.workspaceId)
      .where(sql`${t.readAt} IS NULL`),
    check('activities_kind', sql.raw(`kind IN (${oneOf(ACTIVITY_KINDS)})`)),
  ],
);

// UNIQUE (user_id, channel_id, COALESCE(thread_root_id, ...)) 는 0002 SQL 마이그레이션에 있다.
export const drafts = pgTable(
  'drafts',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id),
    channelId: uuid()
      .notNull()
      .references(() => channels.id),
    threadRootId: uuid().references(() => messages.id, { onDelete: 'cascade' }),
    workspaceId: uuid().notNull(),
    contentJson: jsonb().notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // MSG-10 bootstrap: 내 임시 저장 최근 수정순
    index('drafts_mine').on(t.userId, t.workspaceId, t.updatedAt.desc()),
  ],
);

export const recentSearches = pgTable(
  'recent_searches',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id),
    workspaceId: uuid().notNull(),
    query: text().notNull(),
    searchedAt: tstz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.workspaceId, t.query] }),
    check('recent_searches_query_len', sql`char_length(${t.query}) <= 200`),
  ],
);
