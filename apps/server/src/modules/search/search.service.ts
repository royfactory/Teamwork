import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  channelMembers,
  channels,
  files,
  messages,
  recentSearches,
  users,
  workspaceMembers,
  type Database,
} from '@weave/db';
import {
  LIMITS,
  isEmptySearchQuery,
  parseSearchQuery,
  type ParsedSearchQuery,
  type RecentSearchesResponse,
  type SearchChannelsResponse,
  type SearchFilesResponse,
  type SearchHighlight,
  type SearchMessagesResponse,
  type SearchPeopleResponse,
} from '@weave/shared';
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { Actor } from '../../common/auth/context.js';
import { pgErrorCode } from '../../common/db/tx.js';
import { DomainError } from '../../common/errors/domain-error.js';
import { DB } from '../../common/infra/tokens.js';
import { dmMemberMap, toChannelDto } from '../channels/channel.repo.js';
import { toFileDto } from '../files/file.repo.js';
import { toMessageDto } from '../messages/message.mapper.js';
import { withMessageExtras } from '../reactions/reaction.repo.js';
import { toUserDto } from '../users/user.mapper.js';

/** 검색 쿼리 한 번의 상한 (statement_timeout) */
export const SEARCH_TIMEOUT_MS = 3_000;
const PG_QUERY_CANCELED = '57014';
const escapeLike = (s: string) => s.replace(/[%_\\]/g, '\\$&');
const contains = (s: string) => `%${escapeLike(s)}%`;
const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function dec<T>(c: string | undefined): T | null {
  if (!c) return null;
  try {
    return JSON.parse(Buffer.from(c, 'base64url').toString()) as T;
  } catch {
    throw new DomainError('VALIDATION_FAILED', '커서가 올바르지 않습니다');
  }
}
const dmKeyOf = (ids: string[]) =>
  createHash('sha256')
    .update([...new Set(ids)].sort().join(':'))
    .digest('hex');

/** 본문에서 검색어가 맞은 구간 (대소문자 무시, 겹치면 합친다) */
export function highlightRanges(text: string, needles: string[]): SearchHighlight[] {
  const lower = text.toLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const n of needles) {
    const q = n.toLowerCase();
    if (!q) continue;
    for (let i = lower.indexOf(q); i !== -1; i = lower.indexOf(q, i + q.length))
      ranges.push([i, i + q.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = out.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([...r]);
  }
  return out.slice(0, 50).map(([start, end]) => ({ start, end }));
}

/**
 * SRCH-01/02/04/05/06 검색. 권한은 검색할 때 계산한다: 공개 채널 + 내가 멤버인 비공개 채널·DM (05 §4.4).
 * 본문 검색은 pg_bigm GIN(`content_text LIKE likequery(...)`)을 탄다 (05 §4.5). LIKE라 영문 대소문자를 구분한다
 */
@Injectable()
export class SearchService {
  constructor(@Inject(DB) private readonly db: Database) {}

  private accessible(actor: Actor): SQL {
    return sql`(${channels.type} = 'public' OR EXISTS (SELECT 1 FROM channel_members scm WHERE scm.workspace_id = ${actor.workspaceId} AND scm.channel_id = ${channels.id} AND scm.user_id = ${actor.userId} AND scm.left_at IS NULL))`;
  }

  /** from:/in: 이름 → ID (워크스페이스 활성 멤버 / 접근할 수 있는 채널 / 나와의 DM) */
  private async resolve(actor: Actor, q: ParsedSearchQuery) {
    const wid = actor.workspaceId;
    const people = async (token: string) => {
      const t = token.toLowerCase();
      const rows = await this.db
        .select({ id: users.id })
        .from(workspaceMembers)
        .innerJoin(users, eq(users.id, workspaceMembers.userId))
        .where(
          and(
            eq(workspaceMembers.workspaceId, wid),
            eq(workspaceMembers.status, 'active'),
            or(
              sql`lower(${users.name}) = ${t}`,
              sql`lower(${users.displayName}) = ${t}`,
              sql`lower(split_part(${users.email}::text, '@', 1)) = ${t}`,
              sql`${users.id}::text = ${t}`,
            ),
          ),
        );
      return rows.map((r) => r.id);
    };
    const from = await Promise.all(
      q.from.map(async (token) => ({ token, ids: await people(token) })),
    );
    const inChannels = await Promise.all(
      q.inChannels.map(async (token) => ({
        token,
        ids: (
          await this.db
            .select({ id: channels.id })
            .from(channels)
            .where(
              and(
                eq(channels.workspaceId, wid),
                inArray(channels.type, ['public', 'private']),
                sql`lower(${channels.name}) = ${token.toLowerCase()}`,
                this.accessible(actor),
              ),
            )
        ).map((r) => r.id),
      })),
    );
    const inUsers = await Promise.all(
      q.inUsers.map(async (token) => {
        const ids = await people(token);
        const keys = ids.map((u) => dmKeyOf(u === actor.userId ? [u] : [actor.userId, u]));
        const dms = keys.length
          ? await this.db
              .select({ id: channels.id })
              .from(channels)
              .innerJoin(
                channelMembers,
                and(
                  eq(channelMembers.channelId, channels.id),
                  eq(channelMembers.userId, actor.userId),
                  isNull(channelMembers.leftAt),
                ),
              )
              .where(and(eq(channels.workspaceId, wid), inArray(channels.dmKey, keys)))
          : [];
        return { token, ids: dms.map((d) => d.id) };
      }),
    );
    return { from, inChannels, inUsers };
  }

  /** 검색자 시간대의 날짜 0시 (YYYY-MM-DD + n일) */
  private dayStart(date: string, tz: string, plusDays = 0): SQL {
    return sql`((${date}::date + ${plusDays}::int)::timestamp AT TIME ZONE ${tz})`;
  }

  async messages(
    actor: Actor,
    raw: { q: string; sort: 'relevance' | 'recent'; cursor?: string | undefined; limit: number },
  ): Promise<SearchMessagesResponse> {
    const wid = actor.workspaceId;
    const q = parseSearchQuery(raw.q);
    if (q.terms.length + q.phrases.length > LIMITS.searchTermsMax)
      throw new DomainError(
        'VALIDATION_FAILED',
        `검색어는 ${LIMITS.searchTermsMax}개까지 쓸 수 있습니다`,
      );
    if (
      q.from.length > LIMITS.searchModifierTargetsMax ||
      q.inChannels.length + q.inUsers.length > LIMITS.searchModifierTargetsMax
    )
      throw new DomainError(
        'VALIDATION_FAILED',
        `from:·in:은 각각 ${LIMITS.searchModifierTargetsMax}개까지 쓸 수 있습니다`,
      );
    const resolved = await this.resolve(actor, q);
    const empty: SearchMessagesResponse = {
      hits: [],
      nextCursor: null,
      resolved,
      issues: q.issues,
      narrowedToRecent: false,
    };
    await this.remember(actor, raw.q);
    if (isEmptySearchQuery(q)) return empty;
    // 해석하지 못한 사람·대화방이 있으면 결과가 없다 (조건을 넓히지 않는다)
    if (
      [...resolved.from, ...resolved.inChannels, ...resolved.inUsers].some(
        (r) => r.ids.length === 0,
      )
    )
      return empty;
    const [me] = await this.db
      .select({ tz: users.timezone })
      .from(users)
      .where(eq(users.id, actor.userId));
    const tz = me?.tz ?? 'Asia/Seoul';
    // 글자·숫자가 하나도 없는 토큰(구두점만)은 찾을 의미가 없고 인덱스도 못 탄다 → 빼고 안내한다
    const meaningful = (n: string) => /[\p{L}\p{N}]/u.test(n);
    const needles = [...q.terms, ...q.phrases].filter(meaningful);
    for (const n of [...q.terms, ...q.phrases].filter((x) => !meaningful(x)))
      q.issues.push({ token: n, code: 'unknown_value' });
    if (needles.length === 0 && isEmptySearchQuery({ ...q, terms: [], phrases: [] }))
      return { ...empty, issues: q.issues };
    // 1글자(글자 단위)만으로 찾으면 bigm 인덱스 효율이 낮아 최근 90일로 좁힌다 (05 §4.5)
    const graphemes = (n: string) =>
      [...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(n.replace(/\s+/g, ''))]
        .length;
    const narrowed = needles.length > 0 && needles.every((n) => graphemes(n) < 2);
    const inIds = [...resolved.inChannels, ...resolved.inUsers].flatMap((r) => r.ids);
    const conds: SQL[] = [
      eq(messages.workspaceId, wid),
      eq(messages.kind, 'user'),
      isNull(messages.deletedAt),
      // SRCH-06 접근 가능한 대화방 (검색할 때 계산)
      sql`${messages.channelId} IN (SELECT c.id FROM channels c WHERE c.workspace_id = ${wid} AND (c.type = 'public' OR EXISTS (SELECT 1 FROM channel_members scm WHERE scm.workspace_id = ${wid} AND scm.channel_id = c.id AND scm.user_id = ${actor.userId} AND scm.left_at IS NULL)))`,
      ...needles.map((n) => sql`${messages.contentText} LIKE likequery(${n})`),
    ];
    if (resolved.from.length)
      conds.push(inArray(messages.userId, [...new Set(resolved.from.flatMap((r) => r.ids))]));
    if (inIds.length) conds.push(inArray(messages.channelId, [...new Set(inIds)]));
    if (q.before) conds.push(sql`${messages.createdAt} < ${this.dayStart(q.before, tz)}`);
    if (q.after) conds.push(sql`${messages.createdAt} >= ${this.dayStart(q.after, tz, 1)}`);
    if (q.on)
      conds.push(
        sql`${messages.createdAt} >= ${this.dayStart(q.on, tz)} AND ${messages.createdAt} < ${this.dayStart(q.on, tz, 1)}`,
      );
    if (q.has.includes('file')) conds.push(eq(messages.hasFiles, true));
    if (q.has.includes('link')) conds.push(eq(messages.hasLinks, true));
    if (q.isThread) conds.push(isNotNull(messages.threadRootId));
    if (narrowed) conds.push(sql`${messages.createdAt} > now() - interval '90 days'`);

    const limit = raw.limit;
    let rows: Array<typeof messages.$inferSelect> = [];
    let next: string | null = null;
    try {
      await this.db.transaction(async (tx) => {
        // 한 번의 검색이 DB를 오래 붙잡지 않도록 (SRCH-01 p95 1초 목표, 넘으면 사용자에게 다시 시도 안내)
        await tx.execute(sql`SET LOCAL statement_timeout = ${sql.raw(String(SEARCH_TIMEOUT_MS))}`);
        if (raw.sort === 'recent' || needles.length === 0) {
          const cur = dec<{ at: string; id: string }>(raw.cursor);
          const page = await tx
            .select({ m: messages, at: sql<string>`${messages.createdAt}::text` })
            .from(messages)
            .where(
              and(
                ...conds,
                cur
                  ? sql`(${messages.createdAt}, ${messages.id}) < (${cur.at}::timestamptz, ${cur.id}::uuid)`
                  : undefined,
              ),
            )
            .orderBy(desc(messages.createdAt), desc(messages.id))
            .limit(limit + 1);
          rows = page.slice(0, limit).map((r) => r.m);
          const last = page[limit - 1];
          if (page.length > limit && last) next = enc({ at: last.at, id: last.m.id });
        } else {
          // 관련도 = 유사도 × 90일 최신성 감쇠 (05 §4.5). 관련도 순서는 다시 계산하기 어려워 offset 커서를 쓴다
          const cur = dec<{ offset: number }>(raw.cursor);
          const offset = Math.min(Math.max(cur?.offset ?? 0, 0), 1000);
          const score = sql`bigm_similarity(${messages.contentText}, ${needles[0]!}) * exp(-extract(epoch FROM now() - ${messages.createdAt}) / 7776000)`;
          const page = await tx
            .select()
            .from(messages)
            .where(and(...conds))
            .orderBy(desc(score), desc(messages.createdAt), desc(messages.id))
            .limit(limit + 1)
            .offset(offset);
          rows = page.slice(0, limit);
          if (page.length > limit) next = enc({ offset: offset + limit });
        }
      });
    } catch (err) {
      if (pgErrorCode(err) === PG_QUERY_CANCELED)
        throw new DomainError(
          'SERVICE_UNAVAILABLE',
          '검색이 너무 오래 걸립니다. 검색어를 더 구체적으로 입력해 보세요',
        );
      throw err;
    }
    const dtos = await withMessageExtras(this.db, wid, rows.map(toMessageDto), actor.userId);
    const chanIds = [...new Set(rows.map((r) => r.channelId))];
    const chans = chanIds.length
      ? await this.db
          .select()
          .from(channels)
          .where(and(eq(channels.workspaceId, wid), inArray(channels.id, chanIds)))
      : [];
    const dmIds = chans.filter((c) => c.type === 'dm' || c.type === 'group_dm').map((c) => c.id);
    const dmMembers = await dmMemberMap(this.db, wid, dmIds);
    const byId = new Map(chans.map((c) => [c.id, toChannelDto(c, dmMembers.get(c.id) ?? null)]));
    return {
      hits: dtos.map((m) => ({
        message: m,
        channel: byId.get(m.channelId)!,
        highlights: highlightRanges(m.contentText, needles),
        isThreadReply: !!m.threadRootId,
      })),
      nextCursor: next,
      resolved,
      issues: q.issues,
      narrowedToRecent: narrowed,
    };
  }

  /** SRCH-05 최근 검색어: 같은 검색어는 시각만 갱신, 10개를 넘으면 오래된 것부터 지운다 */
  private async remember(actor: Actor, query: string) {
    const q = query.trim().slice(0, LIMITS.searchQueryMaxLength);
    if (!q) return;
    await this.db
      .insert(recentSearches)
      .values({ userId: actor.userId, workspaceId: actor.workspaceId, query: q })
      .onConflictDoUpdate({
        target: [recentSearches.userId, recentSearches.workspaceId, recentSearches.query],
        set: { searchedAt: new Date() },
      });
    await this.db.execute(sql`
      DELETE FROM recent_searches WHERE user_id = ${actor.userId} AND workspace_id = ${actor.workspaceId}
        AND query NOT IN (SELECT query FROM recent_searches WHERE user_id = ${actor.userId} AND workspace_id = ${actor.workspaceId}
                          ORDER BY searched_at DESC LIMIT ${LIMITS.recentSearchesMax})`);
  }

  async recent(actor: Actor): Promise<RecentSearchesResponse> {
    const rows = await this.db
      .select()
      .from(recentSearches)
      .where(
        and(
          eq(recentSearches.userId, actor.userId),
          eq(recentSearches.workspaceId, actor.workspaceId),
        ),
      )
      .orderBy(desc(recentSearches.searchedAt))
      .limit(LIMITS.recentSearchesMax);
    return {
      queries: rows.map((r) => ({ query: r.query, searchedAt: r.searchedAt.toISOString() })),
    };
  }

  async forget(actor: Actor, query: string) {
    await this.db
      .delete(recentSearches)
      .where(
        and(
          eq(recentSearches.userId, actor.userId),
          eq(recentSearches.workspaceId, actor.workspaceId),
          eq(recentSearches.query, query.trim()),
        ),
      );
  }

  /** SRCH-04 파일명(pg_bigm GIN) + 형식. 접근할 수 있는 대화방에 붙은, 지우지 않은 첨부만 */
  async files(
    actor: Actor,
    raw: { q: string; kind?: string | undefined; cursor?: string | undefined; limit: number },
  ): Promise<SearchFilesResponse> {
    const wid = actor.workspaceId;
    const cur = dec<{ at: string; id: string }>(raw.cursor);
    const page = await this.db
      .select({ f: files, at: sql<string>`${files.createdAt}::text` })
      .from(files)
      .innerJoin(channels, and(eq(channels.id, files.channelId), eq(channels.workspaceId, wid)))
      .innerJoin(messages, and(eq(messages.id, files.messageId), isNull(messages.deletedAt)))
      .where(
        and(
          eq(files.workspaceId, wid),
          isNull(files.deletedAt),
          sql`${files.name} LIKE likequery(${raw.q})`,
          raw.kind ? eq(files.previewKind, raw.kind as 'image') : undefined,
          this.accessible(actor),
          cur
            ? sql`(${files.createdAt}, ${files.id}) < (${cur.at}::timestamptz, ${cur.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(files.createdAt), desc(files.id))
      .limit(raw.limit + 1);
    const rows = page.slice(0, raw.limit);
    const last = rows.at(-1);
    return {
      files: rows.map((r) => toFileDto(r.f)),
      nextCursor: page.length > raw.limit && last ? enc({ at: last.at, id: last.f.id }) : null,
    };
  }

  /** SRCH-04 채널 이름·주제·설명. 공개 채널 + 내 비공개 채널 (DM 제외) */
  async channels(
    actor: Actor,
    raw: { q: string; cursor?: string | undefined; limit: number },
  ): Promise<SearchChannelsResponse> {
    const wid = actor.workspaceId;
    const cur = dec<{ offset: number }>(raw.cursor);
    const offset = Math.min(Math.max(cur?.offset ?? 0, 0), 1000);
    const pattern = contains(raw.q);
    const joined = sql<boolean>`EXISTS (SELECT 1 FROM channel_members jcm WHERE jcm.workspace_id = ${wid} AND jcm.channel_id = ${channels.id} AND jcm.user_id = ${actor.userId} AND jcm.left_at IS NULL)`;
    const page = await this.db
      .select({ c: channels, joined })
      .from(channels)
      .where(
        and(
          eq(channels.workspaceId, wid),
          inArray(channels.type, ['public', 'private']),
          this.accessible(actor),
          or(
            sql`${channels.name} ILIKE ${pattern}`,
            sql`${channels.topic} ILIKE ${pattern}`,
            sql`${channels.purpose} ILIKE ${pattern}`,
          ),
        ),
      )
      .orderBy(sql`(${channels.name} ILIKE ${pattern}) DESC`, asc(channels.name))
      .limit(raw.limit + 1)
      .offset(offset);
    return {
      channels: page.slice(0, raw.limit).map((r) => ({ ...toChannelDto(r.c), joined: r.joined })),
      nextCursor: page.length > raw.limit ? enc({ offset: offset + raw.limit }) : null,
    };
  }

  /** SRCH-04 이름·표시 이름·직함. 워크스페이스 활성 멤버 */
  async people(
    actor: Actor,
    raw: { q: string; cursor?: string | undefined; limit: number },
  ): Promise<SearchPeopleResponse> {
    const cur = dec<{ offset: number }>(raw.cursor);
    const offset = Math.min(Math.max(cur?.offset ?? 0, 0), 1000);
    const pattern = contains(raw.q);
    const page = await this.db
      .select({ u: users })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(
        and(
          eq(workspaceMembers.workspaceId, actor.workspaceId),
          eq(workspaceMembers.status, 'active'),
          or(
            sql`${users.name} ILIKE ${pattern}`,
            sql`${users.displayName} ILIKE ${pattern}`,
            sql`${users.title} ILIKE ${pattern}`,
          ),
        ),
      )
      .orderBy(asc(users.name), asc(users.id))
      .limit(raw.limit + 1)
      .offset(offset);
    return {
      users: page.slice(0, raw.limit).map((r) => toUserDto(r.u)),
      nextCursor: page.length > raw.limit ? enc({ offset: offset + raw.limit }) : null,
    };
  }
}
