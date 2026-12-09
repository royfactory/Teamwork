import { sql } from 'drizzle-orm';
import {
  check,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { citext, createdAt, id, oneOf, tstz, updatedAt } from './_columns.js';

// 05 §3.1 계정 / 인증

export const users = pgTable(
  'users',
  {
    id: id(),
    email: citext().notNull().unique(),
    emailVerifiedAt: tstz(),
    passwordHash: text(), // Argon2id. SSO 전용 계정이면 NULL
    name: text().notNull(),
    displayName: text(),
    title: text(),
    timezone: text().notNull().default('Asia/Seoul'),
    /** UX-07 화면 언어 'ko' | 'en'. NULL = 브라우저 언어를 따른다(사용자가 직접 고름). 기본 'ko' */
    locale: text().default('ko'),
    avatarKey: text(),
    /** AUTH-06 아바타를 바꿀 때마다 1씩 (스토리지 키·캐시 무효화) */
    avatarVersion: integer().notNull().default(0),
    statusEmoji: text(),
    statusText: text(),
    statusExpiresAt: tstz(),
    presenceManual: text(),
    dndUntil: tstz(),
    dndSchedule: jsonb(),
    preferences: jsonb().notNull().default({}),
    failedLoginCount: integer().notNull().default(0),
    lockedUntil: tstz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('users_name_len', sql`char_length(${t.name}) BETWEEN 1 AND 80`),
    check(
      'users_display_name_len',
      sql`${t.displayName} IS NULL OR char_length(${t.displayName}) <= 80`,
    ),
    check('users_title_len', sql`${t.title} IS NULL OR char_length(${t.title}) <= 100`),
    check(
      'users_status_text_len',
      sql`${t.statusText} IS NULL OR char_length(${t.statusText}) <= 100`,
    ),
    check('users_locale', sql`${t.locale} IS NULL OR ${t.locale} IN ('ko', 'en')`),
    check(
      'users_presence_manual',
      sql`${t.presenceManual} IS NULL OR ${t.presenceManual} = 'away'`,
    ),
  ],
);

export const authIdentities = pgTable(
  'auth_identities',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text().notNull(),
    subject: text().notNull(),
    email: citext().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('auth_identities_provider_subject').on(t.provider, t.subject)],
);

export const SESSION_CLIENT_TYPES = ['web', 'desktop'] as const;
export const SESSION_REVOKE_REASONS = [
  'logout',
  'password_reset',
  'admin',
  'reuse_detected',
] as const;

export const sessions = pgTable(
  'sessions',
  {
    id: id(), // JWT sid
    userId: uuid()
      .notNull()
      .references(() => users.id),
    familyId: uuid().notNull(),
    refreshTokenHash: text().notNull().unique(),
    /** 직전 Refresh 토큰 해시. 여러 탭이 거의 동시에 갱신할 때 유예 시간(30초) 안에서만 받아 준다 (AUTH-02) */
    prevRefreshTokenHash: text(),
    /** 마지막으로 Refresh 토큰을 교체한 시각 */
    rotatedAt: tstz(),
    clientType: text().notNull(),
    userAgent: text(),
    ip: inet(),
    lastSeenAt: tstz().notNull().defaultNow(),
    expiresAt: tstz().notNull(),
    revokedAt: tstz(),
    revokedReason: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('sessions_user_active')
      .on(t.userId)
      .where(sql`${t.revokedAt} IS NULL`),
    check('sessions_client_type', sql.raw(`client_type IN (${oneOf(SESSION_CLIENT_TYPES)})`)),
    check(
      'sessions_revoked_reason',
      sql.raw(`revoked_reason IS NULL OR revoked_reason IN (${oneOf(SESSION_REVOKE_REASONS)})`),
    ),
  ],
);

export const AUTH_TOKEN_PURPOSES = ['verify_email', 'reset_password'] as const;

export const authTokens = pgTable(
  'auth_tokens',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text().notNull(),
    tokenHash: text().notNull().unique(),
    expiresAt: tstz().notNull(),
    usedAt: tstz(),
    createdAt: createdAt(),
  },
  () => [check('auth_tokens_purpose', sql.raw(`purpose IN (${oneOf(AUTH_TOKEN_PURPOSES)})`))],
);

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: id(),
  userId: uuid()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  sessionId: uuid()
    .notNull()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  endpoint: text().notNull().unique(),
  p256dh: text().notNull(),
  auth: text().notNull(),
  /** NOTI-04 어느 브라우저인지 (설정 화면 표시용) */
  userAgent: text(),
  /** 연속 발송 실패 수. 410/404(gone)면 바로 지우고, 그 밖의 실패가 쌓이면 지운다 */
  failureCount: integer().notNull().default(0),
  createdAt: createdAt(),
  lastUsedAt: tstz(),
});
