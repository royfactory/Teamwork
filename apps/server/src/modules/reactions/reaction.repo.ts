import { reactions } from '@weave/db';
import { LIMITS, type MessageDto, type ReactionSummaryDto } from '@weave/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../common/db/tx.js';
import { withFiles } from '../files/file.repo.js';

/**
 * MSG-07 메시지별 리액션 요약 (05 §3.4): 이모지별 개수, 앞쪽 10명, 내가 눌렀는지. 이모지는 처음 눌린 순서.
 * 메시지 수와 무관하게 쿼리 한 번
 */
export async function reactionSummaries(
  db: DbOrTx,
  wid: string,
  messageIds: string[],
  me: string,
): Promise<Map<string, ReactionSummaryDto[]>> {
  const map = new Map<string, ReactionSummaryDto[]>();
  if (messageIds.length === 0) return map;
  const rows = await db
    .select({
      messageId: reactions.messageId,
      emoji: reactions.emoji,
      count: sql<number>`count(*)::int`,
      userIds: sql<
        string[]
      >`(array_agg(${reactions.userId} ORDER BY ${reactions.createdAt}, ${reactions.userId}))[1:${sql.raw(String(LIMITS.reactionTooltipUsers))}]`,
      mine: sql<boolean>`bool_or(${reactions.userId} = ${me})`,
      first: sql<Date>`min(${reactions.createdAt})`,
    })
    .from(reactions)
    .where(and(eq(reactions.workspaceId, wid), inArray(reactions.messageId, messageIds)))
    .groupBy(reactions.messageId, reactions.emoji)
    .orderBy(sql`min(${reactions.createdAt})`, reactions.emoji);
  for (const r of rows)
    map.set(r.messageId, [
      ...(map.get(r.messageId) ?? []),
      { emoji: r.emoji, count: r.count, userIds: r.userIds, reactedByMe: r.mine },
    ]);
  return map;
}

/** REST 응답의 MessageDto에 reactions를 채운다 (없으면 []) */
export async function withReactions<T extends MessageDto>(
  db: DbOrTx,
  wid: string,
  dtos: T[],
  me: string,
): Promise<T[]> {
  const map = await reactionSummaries(
    db,
    wid,
    dtos.map((d) => d.id),
    me,
  );
  return dtos.map((d) => ({ ...d, reactions: map.get(d.id) ?? [] }));
}

/** REST 응답의 MessageDto에 리액션 요약과 첨부를 함께 채운다 (MSG-07, FILE-01) */
export async function withMessageExtras<T extends MessageDto>(
  db: DbOrTx,
  wid: string,
  dtos: T[],
  me: string,
): Promise<T[]> {
  return withFiles(db, wid, await withReactions(db, wid, dtos, me));
}
