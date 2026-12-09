import { SearchCursorError, SearchTimeoutError } from './errors.js';
import type {
  MessageSearchQuery,
  MessageSearchResult,
  SearchPage,
  SearchProvider,
} from './index.js';

// PostgresSearchProvider (04 §8.4, 05 §4.4·§4.5). 본문 검색은 pg_bigm GIN(`content_text LIKE likequery(...)`)을 탄다.
// LIKE라 영문 대소문자를 구분한다. 작성·편집·삭제는 같은 트랜잭션에서 인덱스에 반영된다(SRCH-06).

/** pg.Pool과 호환되는 최소 연결 (벤더 타입을 인터페이스에 드러내지 않는다) */
export interface SqlConnection {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
  /** 오류를 넘기면 연결을 풀에 돌려주지 않고 버린다 (pg.PoolClient.release와 같다) */
  release(err?: Error | boolean): void;
}
export interface SqlPool {
  connect(): Promise<SqlConnection>;
}

const PG_QUERY_CANCELED = '57014';
/** 관련도순 offset 커서의 상한 (1,000번째까지만 넘길 수 있다) */
const MAX_OFFSET = 1000;
/** 최신성 감쇠 기준 90일(초) */
const RECENCY_SEC = 7_776_000;

const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function dec(c: string | undefined): Record<string, unknown> | null {
  if (!c) return null;
  let v: unknown;
  try {
    v = JSON.parse(Buffer.from(c, 'base64url').toString());
  } catch {
    throw new SearchCursorError();
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SearchCursorError();
  return v as Record<string, unknown>;
}
/** created_at::text 형식 (`2026-12-09 02:41:16.123456+00`) 또는 ISO 8601 */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/;
/** 형식 + 실제 날짜·시각인지 (13월 같은 값은 DB에서 500이 되므로 여기서 거른다) */
function validTimestamp(at: string): boolean {
  if (!TIMESTAMP.test(at)) return false;
  const [y, m, d] = at.slice(0, 10).split('-').map(Number) as [number, number, number];
  const day = new Date(Date.UTC(y, m - 1, d));
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== m - 1 || day.getUTCDate() !== d)
    return false;
  const iso = at.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
  return !Number.isNaN(Date.parse(iso));
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 최신순 커서 { at, id }. 모양이 틀리면 DB까지 보내지 않고 SearchCursorError (API 400) */
function decRecent(c: string | undefined): { at: string; id: string } | null {
  const v = dec(c);
  if (!v) return null;
  const { at, id } = v;
  if (typeof at !== 'string' || !validTimestamp(at)) throw new SearchCursorError();
  if (typeof id !== 'string' || !UUID.test(id)) throw new SearchCursorError();
  return { at, id };
}

/** 관련도순 커서 { offset }: 0 ~ MAX_OFFSET 정수 */
function decOffset(c: string | undefined): number {
  const v = dec(c);
  if (!v) return 0;
  const { offset } = v;
  if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset > MAX_OFFSET)
    throw new SearchCursorError();
  return offset;
}

export function createPostgresSearchProvider(pool: SqlPool, timeoutMs: number): SearchProvider {
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) throw new Error('timeoutMs는 양의 정수');
  return {
    driver: 'postgres',
    async indexMessage() {},
    async removeMessage() {},

    async searchMessages(q: MessageSearchQuery, page: SearchPage): Promise<MessageSearchResult> {
      const params: unknown[] = [];
      const $ = (v: unknown) => {
        params.push(v);
        return `$${params.length}`;
      };
      const W = $(q.workspaceId);
      const U = $(q.access.userId);
      const tz = q.before || q.after || q.on ? $(q.timezone) : '';
      const dayStart = (date: string, plusDays = 0) =>
        `((${$(date)}::date + ${plusDays})::timestamp AT TIME ZONE ${tz})`;
      const conds = [
        `m.workspace_id = ${W}`,
        `m.kind = 'user'`,
        `m.deleted_at IS NULL`,
        // SRCH-06 접근 가능한 대화방 (검색할 때 현재 멤버십으로 계산)
        `m.channel_id IN (SELECT c.id FROM channels c WHERE c.workspace_id = ${W} AND (c.type = 'public' OR EXISTS (SELECT 1 FROM channel_members scm WHERE scm.workspace_id = ${W} AND scm.channel_id = c.id AND scm.user_id = ${U} AND scm.left_at IS NULL)))`,
        ...q.needles.map((n) => `m.content_text LIKE likequery(${$(n)})`),
      ];
      if (q.fromUserIds?.length) conds.push(`m.user_id = ANY(${$(q.fromUserIds)}::uuid[])`);
      if (q.channelIds?.length) conds.push(`m.channel_id = ANY(${$(q.channelIds)}::uuid[])`);
      if (q.before) conds.push(`m.created_at < ${dayStart(q.before)}`);
      if (q.after) conds.push(`m.created_at >= ${dayStart(q.after, 1)}`);
      if (q.on)
        conds.push(`m.created_at >= ${dayStart(q.on)} AND m.created_at < ${dayStart(q.on, 1)}`);
      if (q.hasFile) conds.push('m.has_files');
      if (q.hasLink) conds.push('m.has_links');
      if (q.isThread) conds.push('m.thread_root_id IS NOT NULL');
      if (q.recentDays)
        conds.push(`m.created_at > now() - make_interval(days => ${$(q.recentDays)}::int)`);

      const limit = page.limit;
      let text: string;
      let next: (rows: Array<{ id: string; at: string }>) => string | null;
      if (page.sort === 'recent' || q.needles.length === 0) {
        const cur = decRecent(page.cursor);
        if (cur)
          conds.push(`(m.created_at, m.id) < (${$(cur.at)}::timestamptz, ${$(cur.id)}::uuid)`);
        text = `SELECT m.id, m.created_at::text AS at FROM messages m WHERE ${conds.join(' AND ')}
                 ORDER BY m.created_at DESC, m.id DESC LIMIT ${$(limit + 1)}`;
        next = (rows) => {
          const last = rows[limit - 1];
          return rows.length > limit && last ? enc({ at: last.at, id: last.id }) : null;
        };
      } else {
        // 관련도 = 유사도 × 90일 최신성 감쇠 (05 §4.5). 관련도 순서는 다시 계산하기 어려워 offset 커서를 쓴다
        const offset = decOffset(page.cursor);
        const score = `bigm_similarity(m.content_text, ${$(q.needles[0])}) * exp(-extract(epoch FROM now() - m.created_at) / ${RECENCY_SEC})`;
        text = `SELECT m.id, m.created_at::text AS at FROM messages m WHERE ${conds.join(' AND ')}
                 ORDER BY ${score} DESC, m.created_at DESC, m.id DESC LIMIT ${$(limit + 1)} OFFSET ${$(offset)}`;
        next = (rows) => (rows.length > limit ? enc({ offset: offset + limit }) : null);
      }

      const client = await pool.connect();
      let rows: Array<{ id: string; at: string }>;
      try {
        await client.query('BEGIN READ ONLY');
        // 한 번의 검색이 DB를 오래 붙잡지 않도록 (SRCH-01 p95 1초 목표, 넘으면 사용자에게 다시 시도 안내)
        await client.query(`SET LOCAL statement_timeout = ${timeoutMs}`);
        rows = (await client.query(text, params)).rows as Array<{ id: string; at: string }>;
        await client.query('COMMIT');
      } catch (err) {
        try {
          await client.query('ROLLBACK');
          client.release();
        } catch (rollbackErr) {
          // 되돌리지 못한 연결은 상태를 알 수 없으니 풀에 돌려주지 않고 버린다
          client.release(rollbackErr instanceof Error ? rollbackErr : true);
        }
        if ((err as { code?: unknown }).code === PG_QUERY_CANCELED) throw new SearchTimeoutError();
        throw err;
      }
      client.release();
      return { ids: rows.slice(0, limit).map((r) => r.id), nextCursor: next(rows) };
    },
  };
}
