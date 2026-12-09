import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './accounts.js';
import { channels } from './channels.js';
import { createdAt, id, oneOf, tstz } from './_columns.js';

// 05 §3.4 메시지. pg_bigm GIN 인덱스는 SQL 마이그레이션(0002)에 있다.

export const MESSAGE_KINDS = ['user', 'system'] as const;

export const messages = pgTable(
  'messages',
  {
    id: id(),
    workspaceId: uuid().notNull(),
    channelId: uuid()
      .notNull()
      .references(() => channels.id),
    seq: bigint({ mode: 'number' }).notNull(),
    userId: uuid().references(() => users.id),
    kind: text().$type<(typeof MESSAGE_KINDS)[number]>().notNull().default('user'),
    systemType: text(),
    systemData: jsonb(),
    clientMsgId: uuid(),
    threadRootId: uuid().references((): AnyPgColumn => messages.id),
    alsoSendToChannel: boolean().notNull().default(false),
    contentJson: jsonb(),
    contentText: text().notNull().default(''),
    hasFiles: boolean().notNull().default(false),
    hasLinks: boolean().notNull().default(false),
    replyCount: integer().notNull().default(0),
    replyParticipantIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    lastReplyAt: tstz(),
    lastReplySeq: bigint({ mode: 'number' }),
    editedAt: tstz(),
    deletedAt: tstz(),
    deletedBy: uuid().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('messages_channel_seq').on(t.channelId, t.seq),
    uniqueIndex('messages_client_msg').on(t.channelId, t.userId, t.clientMsgId),
    index('messages_channel_timeline')
      .on(t.channelId, t.seq.desc())
      .where(sql`${t.threadRootId} IS NULL OR ${t.alsoSendToChannel}`),
    index('messages_thread')
      .on(t.threadRootId, t.seq)
      .where(sql`${t.threadRootId} IS NOT NULL`),
    index('messages_author').on(t.workspaceId, t.userId, t.createdAt.desc()),
    // 03 §17 Q3 삭제 본문 정리 대상(지운 지 30일). 본문을 지우면 인덱스에서 빠진다 (0017)
    index('messages_deleted_unpurged')
      .on(t.deletedAt)
      .where(
        sql`${t.deletedAt} IS NOT NULL AND (${t.contentJson} IS NOT NULL OR ${t.contentText} <> '')`,
      ),
    check('messages_kind', sql.raw(`kind IN (${oneOf(MESSAGE_KINDS)})`)),
    check('messages_system_user', sql`(${t.kind} = 'system') = (${t.userId} IS NULL)`),
    check('messages_thread_flag', sql`NOT ${t.alsoSendToChannel} OR ${t.threadRootId} IS NOT NULL`),
    check('messages_content_len', sql`char_length(${t.contentText}) <= 40000`),
    check('messages_participants_max', sql`cardinality(${t.replyParticipantIds}) <= 5`),
  ],
);

export const MENTION_KINDS = ['user', 'channel', 'here'] as const;

// UNIQUE (message_id, kind, COALESCE(user_id, ...)) 는 0002 SQL 마이그레이션에 있다.
export const messageMentions = pgTable(
  'message_mentions',
  {
    messageId: uuid()
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    kind: text().$type<(typeof MENTION_KINDS)[number]>().notNull(),
    userId: uuid().references(() => users.id),
    /** 규칙 2. 0004 이전 행은 0005에서 채운다 (NOT NULL은 다음 정리 마이그레이션) */
    workspaceId: uuid(),
    /**
     * MSG-03/05 이 대상에게 알림을 보낸 시각. 편집으로 멘션을 뺐다가 다시 넣어도 다시 알리지 않는다.
     * 알림 대상은 이 값이 NULL인 행만이다
     */
    notifiedAt: tstz(),
    /** 편집으로 문서에서 빠진 멘션. 행은 남겨서 알림 이력(notified_at)을 지킨다. 현재 멘션 = removed_at IS NULL */
    removedAt: tstz(),
  },
  (t) => [
    index('message_mentions_user')
      .on(t.userId)
      .where(sql`${t.userId} IS NOT NULL`),
    check('message_mentions_kind', sql.raw(`kind IN (${oneOf(MENTION_KINDS)})`)),
    check('message_mentions_user_kind', sql`(${t.kind} = 'user') = (${t.userId} IS NOT NULL)`),
  ],
);

export const reactions = pgTable(
  'reactions',
  {
    messageId: uuid()
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    emoji: text().notNull(),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    workspaceId: uuid().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.emoji, t.userId] }),
    // MSG-07 앞쪽 10명·누른 사람 목록 (누른 순서)
    index('reactions_by_time').on(t.messageId, t.emoji, t.createdAt),
  ],
);

export const FILE_STATUSES = ['pending', 'processing', 'ready', 'failed'] as const;
export const FILE_PREVIEW_KINDS = ['image', 'pdf', 'video', 'none'] as const;
/** FILE-01 메시지 첨부 / AUTH-06 아바타 원본 */
export const FILE_PURPOSES = ['attachment', 'avatar', 'workspace_icon'] as const;

export const files = pgTable(
  'files',
  {
    id: id(),
    /** 아바타 원본(purpose=avatar)은 사용자 단위라 NULL. 그 밖에는 필수 (files_workspace_purpose) */
    workspaceId: uuid(),
    uploaderId: uuid()
      .notNull()
      .references(() => users.id),
    messageId: uuid().references(() => messages.id),
    channelId: uuid().references(() => channels.id),
    name: text().notNull(),
    mimeDeclared: text(),
    mimeDetected: text(),
    size: bigint({ mode: 'number' }).notNull(),
    storageKey: text().notNull().unique(),
    status: text().$type<(typeof FILE_STATUSES)[number]>().notNull().default('pending'),
    width: integer(),
    height: integer(),
    thumbSizes: integer()
      .array()
      .notNull()
      .default(sql`'{}'::int[]`),
    previewKind: text().$type<(typeof FILE_PREVIEW_KINDS)[number]>().notNull().default('none'),
    sortOrder: smallint().notNull().default(0),
    /** attachment(메시지 첨부) | avatar(아바타 원본, 미첨부 정리 대상이 아니다) */
    purpose: text().$type<(typeof FILE_PURPOSES)[number]>().notNull().default('attachment'),
    /** FILE-06 인라인 미리보기 금지 (SVG·HTML·확장자와 다른 실행 파일). 항상 attachment로 내려보낸다 */
    attachmentOnly: boolean().notNull().default(false),
    attachedAt: tstz(),
    deletedAt: tstz(),
    deletedBy: uuid().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('files_channel_list')
      .on(t.channelId, t.createdAt.desc())
      .where(sql`${t.deletedAt} IS NULL AND ${t.messageId} IS NOT NULL`),
    // 03 §17 Q3 삭제 본문 정리·MSG-06 삭제에서 메시지의 첨부 찾기 (0017)
    index('files_message')
      .on(t.messageId)
      .where(sql`${t.messageId} IS NOT NULL`),
    index('files_unattached')
      .on(t.createdAt)
      .where(sql`${t.messageId} IS NULL`),
    check('files_status', sql.raw(`status IN (${oneOf(FILE_STATUSES)})`)),
    check('files_purpose', sql.raw(`purpose IN (${oneOf(FILE_PURPOSES)})`)),
    check('files_workspace_purpose', sql`(${t.workspaceId} IS NULL) = (${t.purpose} = 'avatar')`),
    check('files_preview_kind', sql.raw(`preview_kind IN (${oneOf(FILE_PREVIEW_KINDS)})`)),
    check('files_name_len', sql`char_length(${t.name}) BETWEEN 1 AND 255`),
    check('files_size', sql`${t.size} >= 0`),
    check('files_attached_channel', sql`(${t.messageId} IS NULL) = (${t.channelId} IS NULL)`),
  ],
);
