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
