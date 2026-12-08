import type { WeaveEvent, MessageDto, ReactionSummaryDto, ThreadFollowDto } from '@weave/shared';
import { LIMITS } from '@weave/shared';

// 메시지 단위의 순수 함수 (M2: 스레드·리액션). workspace.ts의 reduceEvent가 쓴다. 모두 멱등이다

/** backend 결정 (4): 채널 타임라인에 넣을 메시지 = 루트 메시지 또는 "채널에도 보내기"한 답글 */
export const inTimeline = (m: Pick<MessageDto, 'threadRootId' | 'alsoSendToChannel'>) =>
  m.threadRootId === null || !!m.alsoSendToChannel;

export interface ThreadCache {
  root: MessageDto | null;
  /** seq 오름차순 */
  replies: MessageDto[];
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
  follow: ThreadFollowDto | null;
}

/**
 * backend 결정 (2): 이벤트로 오는 MessageDto에는 reactions가 없다 → 기존 값을 유지한다.
 * REST 응답처럼 reactions가 있으면 그것을 쓴다
 */
export function keepReactions(next: MessageDto, prev: MessageDto | undefined): MessageDto {
  if (next.reactions !== undefined || !prev?.reactions) return next;
  return { ...next, reactions: prev.reactions };
}

type ReactionEvent = Extract<WeaveEvent, { type: 'reaction.added' | 'reaction.removed' }>;

/**
 * MSG-07 리액션 변경 반영. count는 권위 있는 총 개수(0이면 뺀다). 누른 사람 목록(최대 10명)은 앞쪽만 갖고 있으므로
 * 더하거나 뺀다. reactedByMe는 그 사용자가 나일 때만 바꾼다(backend 결정 2)
 */
export function applyReaction(
  reactions: ReactionSummaryDto[] | undefined,
  change: { emoji: string; userId: string; count: number },
  added: boolean,
  me: string,
): ReactionSummaryDto[] {
  const list = reactions ?? [];
  const i = list.findIndex((r) => r.emoji === change.emoji);
  if (change.count <= 0) return i < 0 ? list : list.filter((_, j) => j !== i);
  const prev = list[i];
  const ids = prev?.userIds ?? [];
  const userIds = added
    ? ids.includes(change.userId)
      ? ids
      : ids.length < LIMITS.reactionTooltipUsers
        ? [...ids, change.userId]
        : ids
    : ids.filter((u) => u !== change.userId);
  const reactedByMe = change.userId === me ? added : prev?.reactedByMe;
  const next: ReactionSummaryDto = {
    emoji: change.emoji,
    count: change.count,
    userIds,
    ...(reactedByMe !== undefined ? { reactedByMe } : {}),
  };
  if (i < 0) return list.length >= LIMITS.reactionMaxDistinctEmoji ? list : [...list, next];
  return list.map((r, j) => (j === i ? next : r));
}

export const reactionEventDelta = (e: ReactionEvent) => ({
  emoji: e.data.emoji,
  userId: e.data.userId,
  count: e.data.count,
});

/** 내가 눌렀는가: 서버가 준 reactedByMe가 있으면 그것, 없으면 앞쪽 목록에 내가 있는가 */
export const reactedByMe = (r: ReactionSummaryDto, me: string) =>
  r.reactedByMe ?? r.userIds.includes(me);
