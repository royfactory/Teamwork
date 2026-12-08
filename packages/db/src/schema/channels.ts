import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './accounts.js';
import { workspaces } from './workspaces.js';
import { createdAt, id, oneOf, tstz, updatedAt } from './_columns.js';

// 05 §3.3 대화방

export const CHANNEL_TYPES = ['public', 'private', 'dm', 'group_dm'] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];

export const channels = pgTable(
  'channels',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id),
    type: text().$type<ChannelType>().notNull(),
    name: text(),
    topic: text(),
    purpose: text(),
    isGeneral: boolean().notNull().default(false),
    dmKey: text(),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    archivedAt: tstz(),
    archivedBy: uuid().references(() => users.id),
    /** 메시지 순번 카운터. 모든 메시지가 올린다 (04 §5.1) */
    lastSeq: bigint({ mode: 'number' }).notNull().default(0),
    /** 안 읽음으로 칠 마지막 메시지 seq (04 §5.2) */
    lastUnreadSeq: bigint({ mode: 'number' }).notNull().default(0),
    lastMessageAt: tstz(),
    memberCount: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('channels_name_unique')
      .on(t.workspaceId, t.name)
      .where(sql`${t.type} IN ('public', 'private')`),
    uniqueIndex('channels_dm_key_unique')
      .on(t.workspaceId, t.dmKey)
      .where(sql`${t.dmKey} IS NOT NULL`),
    uniqueIndex('channels_general_unique')
      .on(t.workspaceId)
      .where(sql`${t.isGeneral}`),
    index('channels_browser')
      .on(t.workspaceId, t.type, t.name)
      .where(sql`${t.archivedAt} IS NULL`),
    check('channels_type', sql.raw(`type IN (${oneOf(CHANNEL_TYPES)})`)),
    check('channels_dm_key', sql`(${t.type} IN ('dm', 'group_dm')) = (${t.dmKey} IS NOT NULL)`),
    check(
      'channels_name_required',
      sql`(${t.type} IN ('public', 'private')) = (${t.name} IS NOT NULL)`,
    ),
    // CH-01 이름 규칙: 1~80자, 한글·영소문자·숫자·-·_ (정규화는 @weave/shared normalizeChannelName)
    check(
      'channels_name_format',
      sql`${t.name} IS NULL OR (char_length(${t.name}) BETWEEN 1 AND 80 AND ${t.name} ~ '^[가-힣ㄱ-ㅎㅏ-ㅣa-z0-9_-]+$')`,
    ),
    check('channels_topic_len', sql`${t.topic} IS NULL OR char_length(${t.topic}) <= 250`),
    check('channels_purpose_len', sql`${t.purpose} IS NULL OR char_length(${t.purpose}) <= 250`),
    check('channels_general_public', sql`NOT ${t.isGeneral} OR ${t.type} = 'public'`),
    check('channels_seq_order', sql`${t.lastUnreadSeq} <= ${t.lastSeq}`),
  ],
);

export const CHANNEL_NOTIFY = ['default', 'all', 'mentions', 'none'] as const;

export const channelMembers = pgTable(
  'channel_members',
  {
    channelId: uuid()
      .notNull()
      .references(() => channels.id),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id),
    lastReadSeq: bigint({ mode: 'number' }).notNull().default(0),
    notify: text().notNull().default('default'),
    muted: boolean().notNull().default(false),
    joinedAt: tstz().notNull().defaultNow(),
    leftAt: tstz(),
    hiddenAt: tstz(),
  },
  (t) => [
    primaryKey({ columns: [t.channelId, t.userId] }),
    index('channel_members_mine')
      .on(t.workspaceId, t.userId)
      .where(sql`${t.leftAt} IS NULL`),
    index('channel_members_active')
      .on(t.channelId)
      .where(sql`${t.leftAt} IS NULL`),
    check('channel_members_notify', sql.raw(`notify IN (${oneOf(CHANNEL_NOTIFY)})`)),
  ],
);
