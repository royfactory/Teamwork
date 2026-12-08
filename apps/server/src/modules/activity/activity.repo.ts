import { activities } from '@weave/db';
import { LIMITS, type ActivityDto } from '@weave/shared';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../common/db/tx.js';
import { toMessageDto, type MessageRow } from '../messages/message.mapper.js';

export type ActivityRow = typeof activities.$inferSelect;

export function toActivityDto(a: ActivityRow, m: MessageRow): ActivityDto {
  const actorIds = a.actorIds.length > 0 ? a.actorIds : a.actorId ? [a.actorId] : [];
  return {
    id: a.id,
    kind: a.kind,
    channelId: a.channelId ?? m.channelId,
    messageId: a.messageId,
    threadRootId: a.threadRootId ?? m.threadRootId,
    actorId: a.actorId,
    emoji: a.emoji,
    actorCount: Math.max(a.actorCount, 1),
    actorIds: actorIds.slice(0, LIMITS.reactionTooltipUsers),
    message: toMessageDto(m),
    readAt: a.readAt?.toISOString() ?? null,
    createdAt: a.createdAt.toISOString(),
  };
}

/**
 * NOTI-02 지금 볼 수 있는 Activity인가: 원문 대화방이 공개 채널이거나 받는 사람이 그 대화방의 활성 멤버.
 * 목록과 안 읽은 수가 같은 조건을 쓴다 (나간 비공개 채널의 항목은 둘 다에서 빠진다)
 */
export const activityReadable = (wid: string) => sql`EXISTS (
  SELECT 1 FROM messages am JOIN channels ac ON ac.id = am.channel_id AND ac.workspace_id = ${wid}
   WHERE am.id = ${activities.messageId} AND am.workspace_id = ${wid}
     AND (ac.type = 'public' OR EXISTS (
       SELECT 1 FROM channel_members acm
        WHERE acm.workspace_id = ${wid} AND acm.channel_id = ac.id
          AND acm.user_id = ${activities.userId} AND acm.left_at IS NULL)))`;

/** NOTI-02 안 읽은 Activity 수 (사용자별, 쿼리 한 번) */
export async function unreadActivityCounts(
  db: DbOrTx,
  wid: string,
  userIds: string[],
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (userIds.length === 0) return map;
  const rows = await db
    .select({ userId: activities.userId, n: sql<number>`count(*)::int` })
    .from(activities)
    .where(
      and(
        eq(activities.workspaceId, wid),
        inArray(activities.userId, userIds),
        isNull(activities.readAt),
        activityReadable(wid),
      ),
    )
    .groupBy(activities.userId);
  for (const r of rows) map.set(r.userId, r.n);
  return map;
}
