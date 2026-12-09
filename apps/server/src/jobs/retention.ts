import type { Database } from '@weave/db';
import type { SearchProvider } from '@weave/providers';
import { sql, type SQL } from 'drizzle-orm';
import type pg from 'pg';
import { PROVISIONAL } from '../common/defaults/provisional.js';
import { retentionPurged } from '../common/metrics/metrics.js';

/**
 * 보관 기간 정리 (04 §8.7, 05 §3.9, 00 §3.5 C7). 워크스페이스를 가로지르는 운영 작업이라
 * 리포지토리 규칙(첫 인자 workspaceId)의 예외다 — 행마다 자기 workspace_id로만 연결한다.
 * 이벤트·감사 로그는 남기지 않는다: 클라이언트는 이미 "삭제된 메시지"만 봤으므로 화면이 바뀌지 않는다.
 */

/** 한 트랜잭션(한 문장)에서 처리하는 행 수. 잠금을 짧게 둔다 */
export const RETENTION_BATCH = 500;
/** 한 번 실행에서 최대 배치 수 (남은 것은 다음 주기에). 잠금 하나를 오래 쥐지 않게 */
export const RETENTION_MAX_BATCHES = 20;

export interface PurgeOptions {
  retentionDays?: number;
  batchSize?: number;
  maxBatches?: number;
  /** 종료 중이면 true. 배치 사이에서 확인하고 멈춘다(지금 배치는 커밋까지 한다) */
  shouldStop?: () => boolean;
  /** 외부 검색 색인이 있으면 거기서도 뺀다 (postgres는 본문 컬럼을 직접 검색하므로 할 일이 없다) */
  search?: Pick<SearchProvider, 'removeMessage'>;
}

export interface PurgeResult {
  messages: number;
  files: number;
  pushJobs: number;
  batches: number;
}

/**
 * MSG-06 · 03 §17 Q3 (D-Q3): 소프트 삭제한 지 30일 지난 메시지의 본문을 지운다.
 * - 행은 묘비로 남긴다(seq·스레드 구조·답글 수 유지). content_json NULL, content_text '', has_files/has_links false
 * - pg_bigm 검색은 content_text를 직접 보므로 본문을 지우면 검색에서도 빠진다(이미 deleted_at IS NULL 조건으로 빠져 있다)
 * - 첨부: 아직 지움 표시가 없는 파일에 메시지 삭제 시각으로 표시 → file-cleanup이 스토리지(원본·썸네일·업로드 키)와 행을 지운다
 * - 아직 남은 notify.push 작업(포기한 dead 포함)의 알림 미리보기 본문도 지운다
 * 편집 이력 테이블은 없고, 임시 저장(drafts)은 보내지 않은 본인 입력이라 대상이 아니다.
 */
export async function purgeDeletedMessages(
  db: Database,
  opts: PurgeOptions = {},
): Promise<PurgeResult> {
  const days = opts.retentionDays ?? PROVISIONAL.deletedMessageBodyRetentionDays;
  const size = opts.batchSize ?? RETENTION_BATCH;
  const max = opts.maxBatches ?? RETENTION_MAX_BATCHES;
  const out: PurgeResult = { messages: 0, files: 0, pushJobs: 0, batches: 0 };
  while (out.batches < max && !opts.shouldStop?.()) {
    const { rows } = await db.execute<{
      messages: { id: string; wid: string }[] | null;
      files: number;
      jobs: number;
    }>(sql`
      WITH picked AS (
        SELECT id, workspace_id, deleted_at, deleted_by FROM messages
         WHERE deleted_at IS NOT NULL
           AND (content_json IS NOT NULL OR content_text <> '')
           AND deleted_at < now() - make_interval(days => ${days})
         ORDER BY deleted_at
         LIMIT ${size}
         FOR UPDATE SKIP LOCKED
      ), purged AS (
        UPDATE messages m
           SET content_json = NULL, content_text = '', has_files = false, has_links = false
          FROM picked p
         WHERE m.id = p.id
        RETURNING m.id, m.workspace_id
      ), f AS (
        UPDATE files
           SET deleted_at = p.deleted_at, deleted_by = COALESCE(files.deleted_by, p.deleted_by)
          FROM picked p
         WHERE files.message_id = p.id AND files.workspace_id = p.workspace_id
           AND files.deleted_at IS NULL
        RETURNING files.id
      ), j AS (
        DELETE FROM jobs
         WHERE kind = 'notify.push'
           AND payload->'payload'->>'messageId' IN (SELECT id::text FROM picked)
        RETURNING jobs.id
      )
      SELECT (SELECT json_agg(json_build_object('id', id, 'wid', workspace_id)) FROM purged) AS messages,
             (SELECT count(*) FROM f)::int AS files,
             (SELECT count(*) FROM j)::int AS jobs`);
    const r = rows[0]!;
    const purged = r.messages ?? [];
    out.batches += 1;
    out.messages += purged.length;
    out.files += r.files;
    out.pushJobs += r.jobs;
    if (opts.search) for (const m of purged) await opts.search.removeMessage(m.wid, m.id);
    if (purged.length < size) break;
  }
  retentionPurged.inc({ kind: 'message_body' }, out.messages);
  retentionPurged.inc({ kind: 'message_file' }, out.files);
  retentionPurged.inc({ kind: 'push_job' }, out.pushJobs);
  return out;
}

export interface ExpiredCleanupResult {
  invites: number;
  inviteLinks: number;
  sessions: number;
  authTokens: number;
}

/**
 * WS-03 · AUTH-05: 만료·폐기된 초대와 세션 정리 (D-RETENTION).
 * - 이메일 초대·초대 링크: 폐기 또는 만료된 지 30일 (수락한 이메일 초대도 만료 7일 + 30일 뒤). 그 뒤 그 토큰은 410 대신 404
 * - 세션: 만료 또는 폐기된 지 7일 (push_subscriptions는 FK CASCADE로 함께 지워진다)
 * - auth_tokens: 만료 또는 사용한 지 7일
 * 사용 횟수만 다 쓰고 만료가 없는 링크는 시각이 없어 남긴다(관리 화면에서 폐기하면 대상이 된다).
 * 속도 제한·로그인 잠금·WS 티켓·재인증 표시는 모두 Redis TTL 키라 DB에 정리할 것이 없다.
 */
export async function cleanupExpiredAuth(
  db: Database,
  opts: Pick<PurgeOptions, 'batchSize' | 'maxBatches' | 'shouldStop'> & {
    inviteRetentionDays?: number;
    sessionRetentionDays?: number;
  } = {},
): Promise<ExpiredCleanupResult> {
  const inviteDays = opts.inviteRetentionDays ?? PROVISIONAL.expiredInviteRetentionDays;
  const sessionDays = opts.sessionRetentionDays ?? PROVISIONAL.expiredSessionRetentionDays;
  const size = opts.batchSize ?? 1000;
  const max = opts.maxBatches ?? RETENTION_MAX_BATCHES;
  const targets: Record<keyof ExpiredCleanupResult, SQL> = {
    invites: sql`DELETE FROM workspace_invites WHERE id IN (
        SELECT id FROM workspace_invites
         WHERE revoked_at < now() - make_interval(days => ${inviteDays})
            OR expires_at < now() - make_interval(days => ${inviteDays})
         LIMIT ${size} FOR UPDATE SKIP LOCKED) RETURNING id`,
    inviteLinks: sql`DELETE FROM invite_links WHERE id IN (
        SELECT id FROM invite_links
         WHERE revoked_at < now() - make_interval(days => ${inviteDays})
            OR expires_at < now() - make_interval(days => ${inviteDays})
         LIMIT ${size} FOR UPDATE SKIP LOCKED) RETURNING id`,
    sessions: sql`DELETE FROM sessions WHERE id IN (
        SELECT id FROM sessions
         WHERE expires_at < now() - make_interval(days => ${sessionDays})
            OR revoked_at < now() - make_interval(days => ${sessionDays})
         LIMIT ${size} FOR UPDATE SKIP LOCKED) RETURNING id`,
    authTokens: sql`DELETE FROM auth_tokens WHERE id IN (
        SELECT id FROM auth_tokens
         WHERE expires_at < now() - make_interval(days => ${sessionDays})
            OR used_at < now() - make_interval(days => ${sessionDays})
         LIMIT ${size} FOR UPDATE SKIP LOCKED) RETURNING id`,
  };
  const out: ExpiredCleanupResult = { invites: 0, inviteLinks: 0, sessions: 0, authTokens: 0 };
  for (const k of Object.keys(targets) as (keyof ExpiredCleanupResult)[]) {
    for (let b = 0; b < max && !opts.shouldStop?.(); b++) {
      const { rows } = await db.execute(targets[k]);
      out[k] += rows.length;
      if (rows.length < size) break;
    }
  }
  retentionPurged.inc({ kind: 'invite' }, out.invites);
  retentionPurged.inc({ kind: 'invite_link' }, out.inviteLinks);
  retentionPurged.inc({ kind: 'session' }, out.sessions);
  retentionPurged.inc({ kind: 'auth_token' }, out.authTokens);
  return out;
}

/** advisory lock 키 공간 (주기 작업 전용) */
const CRON_LOCK_CLASS = 0x5745_4156; // 'WEAV'

/**
 * 여러 Worker 중 하나만 실행한다: 전용 연결에서 `pg_try_advisory_lock`. 잡지 못하면 건너뛴다(null).
 * 세션 잠금이라 프로세스가 죽어 연결이 끊기면 DB가 바로 풀어 준다(TTL·갱신이 필요 없다)
 */
export async function withCronLock<T>(
  pool: Pick<pg.Pool, 'connect'>,
  name: string,
  fn: () => Promise<T>,
): Promise<T | null> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    const { rows } = await client.query<{ ok: boolean }>(
      'SELECT pg_try_advisory_lock($1, hashtext($2)) AS ok',
      [CRON_LOCK_CLASS, name],
    );
    if (!rows[0]?.ok) return null;
    try {
      return await fn();
    } finally {
      await client
        .query('SELECT pg_advisory_unlock($1, hashtext($2))', [CRON_LOCK_CLASS, name])
        .catch((err: Error) => {
          broken = err; // 풀지 못한 연결은 풀에 돌려주지 않고 버린다(잠금도 같이 풀린다)
        });
    }
  } finally {
    client.release(broken);
  }
}
