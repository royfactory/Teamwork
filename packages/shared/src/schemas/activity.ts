import { z } from 'zod';
import { LIMITS } from '../constants/limits.js';
import { EmojiShortcode } from './doc.js';
import { MessageDto } from './messages.js';

// Activity (NOTI-02). 경로 앞에 /workspaces/:wid 가 붙는다

/** 05 activities.kind. channel_mention = @channel / @here */
export const ActivityKind = z.enum(['mention', 'channel_mention', 'reaction', 'thread_reply']);
export type ActivityKind = z.infer<typeof ActivityKind>;

/** 화면 필터: 멘션 = mention + channel_mention */
export const ActivityFilter = z.enum(['all', 'mentions', 'reactions', 'threads']);
export type ActivityFilter = z.infer<typeof ActivityFilter>;

export const ActivityDto = z.object({
  id: z.uuid(),
  kind: ActivityKind,
  channelId: z.uuid(),
  messageId: z.uuid(),
  /** 답글이면 루트 ID (누르면 스레드로 이동) */
  threadRootId: z.uuid().nullable(),
  /** 리액션한 사람 / 답글 작성자 / 멘션한 사람 */
  actorId: z.uuid().nullable(),
  emoji: EmojiShortcode.nullable(),
  /**
   * 리액션은 같은 메시지·이모지에 1시간 안에 생긴 것을 한 항목으로 묶는다 (05 §3.5).
   * 묶인 사람 수와 앞쪽 몇 명. 리액션이 아니면 1, [actorId]
   */
  actorCount: z.number().int().positive(),
  actorIds: z.array(z.uuid()).max(LIMITS.reactionTooltipUsers),
  /** 원문 미리보기. 원문에 접근할 수 없게 됐으면(나간 비공개 채널 등) 항목 자체가 오지 않는다. 삭제됐으면 placeholder */
  message: MessageDto,
  readAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type ActivityDto = z.infer<typeof ActivityDto>;

/** GET /activity?filter=&cursor=&limit= — 최신순 */
export const ListActivityQuery = z.object({
  filter: ActivityFilter.default('all'),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(LIMITS.activityPageSize),
});
export type ListActivityQuery = z.input<typeof ListActivityQuery>;

export const ListActivityResponse = z.object({
  items: z.array(ActivityDto),
  nextCursor: z.string().nullable(),
  /** 필터와 무관한 전체 안 읽은 수 (사이드바 숫자) */
  unreadCount: z.number().int().nonnegative(),
});
export type ListActivityResponse = z.infer<typeof ListActivityResponse>;

/** POST /activity/read — 항목 몇 개 또는 전부 */
export const MarkActivityReadBody = z.union([
  z.object({ ids: z.array(z.uuid()).min(1).max(LIMITS.activityReadBatchMax) }),
  z.object({ all: z.literal(true) }),
]);
export type MarkActivityReadBody = z.infer<typeof MarkActivityReadBody>;

/** 응답 = activity.read 이벤트 페이로드 (권위 있는 값) */
export const ActivityReadStateDto = z.object({
  /** null이면 전부 읽음 */
  ids: z.array(z.uuid()).nullable(),
  unreadCount: z.number().int().nonnegative(),
});
export type ActivityReadStateDto = z.infer<typeof ActivityReadStateDto>;

/** activity.created 이벤트 페이로드. 리액션 묶음이 갱신되면 같은 id로 다시 온다(덮어쓴다) */
export const ActivityCreatedPayload = z.object({
  activity: ActivityDto,
  unreadCount: z.number().int().nonnegative(),
});
export type ActivityCreatedPayload = z.infer<typeof ActivityCreatedPayload>;
