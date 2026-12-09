import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './accounts.js';
import { citext, createdAt, id, oneOf, tstz, updatedAt } from './_columns.js';

// 05 §3.2 워크스페이스

export interface WorkspaceSettings {
  whoCanInvite: 'members' | 'admins';
  whoCanCreateChannels: 'members' | 'admins';
  maxFileSizeMb: number;
  defaultChannelIds: string[];
}
export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  whoCanInvite: 'members',
  whoCanCreateChannels: 'members',
  maxFileSizeMb: 100,
  defaultChannelIds: [],
};

export const workspaces = pgTable(
  'workspaces',
  {
    id: id(),
    name: text().notNull(),
    slug: citext().notNull().unique(),
    /** WS-05 아이콘 webp 접두 경로 ws/{wid}/icon/v{버전} */
    iconKey: text(),
    /** WS-05 아이콘을 바꿀 때마다 +1 (서명 URL 경로) */
    iconVersion: integer().notNull().default(0),
    ownerId: uuid()
      .notNull()
      .references(() => users.id),
    settings: jsonb().$type<WorkspaceSettings>().notNull().default(DEFAULT_WORKSPACE_SETTINGS),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('workspaces_name_len', sql`char_length(${t.name}) BETWEEN 1 AND 50`),
    check('workspaces_slug_format', sql`${t.slug}::text ~ '^[a-z0-9-]{3,30}$'`),
  ],
);

export const WORKSPACE_ROLES = ['owner', 'admin', 'member'] as const;
export const MEMBER_STATUSES = ['active', 'deactivated', 'left'] as const;
export const NOTIFY_DEFAULTS = ['all', 'mentions', 'none'] as const;
export const NOTIFY_THREADS = ['all', 'mentions'] as const;

export const workspaceMembers = pgTable(
  'workspace_members',
  {
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    role: text().notNull().default('member'),
    status: text().notNull().default('active'),
    notifyDefault: text().notNull().default('mentions'),
    notifyThreads: text().notNull().default('all'),
    notifyKeywords: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    emailNotify: boolean().notNull().default(true),
    lastEmailNotifiedAt: tstz(),
    joinedAt: tstz().notNull().defaultNow(),
    deactivatedAt: tstz(),
    deactivatedBy: uuid().references(() => users.id),
    lastActiveAt: tstz(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    index('workspace_members_user_active')
      .on(t.userId)
      .where(sql`${t.status} = 'active'`),
    check('workspace_members_role', sql.raw(`role IN (${oneOf(WORKSPACE_ROLES)})`)),
    check('workspace_members_status', sql.raw(`status IN (${oneOf(MEMBER_STATUSES)})`)),
    check(
      'workspace_members_notify_default',
      sql.raw(`notify_default IN (${oneOf(NOTIFY_DEFAULTS)})`),
    ),
    check(
      'workspace_members_notify_threads',
      sql.raw(`notify_threads IN (${oneOf(NOTIFY_THREADS)})`),
    ),
    check('workspace_members_keywords_max', sql`cardinality(${t.notifyKeywords}) <= 20`),
  ],
);

export const workspaceAllowedDomains = pgTable(
  'workspace_allowed_domains',
  {
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id),
    domain: citext().notNull(),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.domain] }),
    index('workspace_allowed_domains_domain').on(t.domain),
  ],
);

export const workspaceInvites = pgTable(
  'workspace_invites',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id),
    email: citext().notNull(),
    tokenHash: text().notNull().unique(),
    invitedBy: uuid()
      .notNull()
      .references(() => users.id),
    expiresAt: tstz().notNull(),
    acceptedAt: tstz(),
    acceptedUserId: uuid().references(() => users.id),
    revokedAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('workspace_invites_pending_email')
      .on(t.workspaceId, t.email)
      .where(sql`${t.acceptedAt} IS NULL AND ${t.revokedAt} IS NULL`),
  ],
);

export const inviteLinks = pgTable(
  'invite_links',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id),
    token: text().notNull().unique(),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    expiresAt: tstz(),
    maxUses: integer(),
    useCount: integer().notNull().default(0),
    revokedAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [check('invite_links_uses', sql`${t.maxUses} IS NULL OR ${t.useCount} <= ${t.maxUses}`)],
);

export const workspaceSlugHistory = pgTable('workspace_slug_history', {
  oldSlug: citext().primaryKey(),
  workspaceId: uuid()
    .notNull()
    .references(() => workspaces.id),
  changedAt: tstz().notNull().defaultNow(),
});

/**
 * OPS 관리 감사 로그 (05 §3.2 `audit_logs`, 09 §4.4). 관리자 조치(ADM-01·02, WS-05)를 조치와 같은 트랜잭션에서 남긴다.
 * events(48시간 보관)와 달리 지우지 않는다. 행 수정·삭제는 트리거가 막는다(0015 SQL)
 */
export const AUDIT_ACTIONS = [
  'member.role_changed',
  'member.deactivated',
  'member.reactivated',
  'workspace.ownership_transferred',
  'workspace.slug_changed',
  'workspace.settings_changed',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id),
    /** 조치한 사람 */
    actorId: uuid()
      .notNull()
      .references(() => users.id),
    action: text().$type<AuditAction>().notNull(),
    /** 대상 사용자 (멤버 조치·소유권 이전). 워크스페이스 설정 조치는 NULL */
    targetUserId: uuid().references(() => users.id),
    /** 바뀐 값만 before/after로. 비밀번호·토큰·메시지 본문은 넣지 않는다 */
    details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    requestId: text(),
    ip: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_logs_ws_created').on(t.workspaceId, t.createdAt.desc()),
    check('audit_logs_action', sql.raw(`action IN (${oneOf(AUDIT_ACTIONS)})`)),
  ],
);
