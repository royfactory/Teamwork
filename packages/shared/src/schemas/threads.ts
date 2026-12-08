import { z } from 'zod';
import { LIMITS } from '../constants/limits.js';
import { MessageDto } from './messages.js';

// 스레드 팔로우 · 모아보기 · 읽음 (THR-04, THR-05). 경로 앞에 /workspaces/:wid 가 붙는다

/** GET /threads?cursor=&limit= — 내가 팔로우한 스레드, 마지막 답글 최신순 */
export const ListThreadsQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(LIMITS.threadListPageSize),
});
export type ListThreadsQuery = z.input<typeof ListThreadsQuery>;

export const ThreadListItemDto = z.object({
  root: MessageDto,
  channelId: z.uuid(),
  lastReadReplySeq: z.number().int().nonnegative(),
  /** root.lastReplySeq > lastReadReplySeq */
  hasUnread: z.boolean(),
  /** 최근 답글 최대 3개 (seq 오름차순). 이 화면에서 바로 답글을 쓸 수 있다 (THR-05) */
  latestReplies: z.array(MessageDto).max(LIMITS.threadListPreviewReplies),
});
export type ThreadListItemDto = z.infer<typeof ThreadListItemDto>;

export const ListThreadsResponse = z.object({
  threads: z.array(ThreadListItemDto),
  nextCursor: z.string().nullable(),
  /** 사이드바 "스레드" 굵게/숫자 */
  unreadCount: z.number().int().nonnegative(),
});
export type ListThreadsResponse = z.infer<typeof ListThreadsResponse>;

/** POST /threads/:rootId/read — 스레드 읽음 위치. 앞으로만 이동한다 */
export const MarkThreadReadBody = z.object({ seq: z.number().int().nonnegative() });
export type MarkThreadReadBody = z.infer<typeof MarkThreadReadBody>;

/** 스레드 읽음 응답 = thread_read.updated 이벤트 페이로드 (권위 있는 값) */
export const ThreadReadStateDto = z.object({
  rootId: z.uuid(),
  channelId: z.uuid(),
  lastReadReplySeq: z.number().int().nonnegative(),
  /** 이 워크스페이스에서 안 읽은 답글이 있는 팔로우 스레드 수 */
  unreadThreadCount: z.number().int().nonnegative(),
});
export type ThreadReadStateDto = z.infer<typeof ThreadReadStateDto>;

/** thread.updated 이벤트 페이로드 (THR-02 요약 실시간 갱신) */
export const ThreadSummaryDto = z.object({
  rootId: z.uuid(),
  channelId: z.uuid(),
  replyCount: z.number().int().nonnegative(),
  replyParticipantIds: z.array(z.uuid()).max(LIMITS.threadSummaryParticipants),
  lastReplyAt: z.iso.datetime().nullable(),
  lastReplySeq: z.number().int().nullable(),
});
export type ThreadSummaryDto = z.infer<typeof ThreadSummaryDto>;
