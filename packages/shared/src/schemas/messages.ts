import { z } from 'zod';
import { LIMITS } from '../constants/limits.js';
import { Doc, EmojiShortcode } from './doc.js';
import { FileDto } from './files.js';

/**
 * MSG-07 메시지에 붙은 리액션 요약 (이모지별 1개).
 * - `userIds`: 앞쪽 최대 10명 (툴팁 "외 N명"은 count - userIds.length)
 * - `reactedByMe`: 요청한 사람 기준이라 **REST 응답에만** 있다. 이벤트로 퍼지는 MessageDto에는 없다
 */
export const ReactionSummaryDto = z.object({
  emoji: EmojiShortcode,
  count: z.number().int().positive(),
  userIds: z.array(z.uuid()).max(LIMITS.reactionTooltipUsers),
  reactedByMe: z.boolean().optional(),
});
export type ReactionSummaryDto = z.infer<typeof ReactionSummaryDto>;

export const MessageDto = z.object({
  id: z.uuid(),
  channelId: z.uuid(),
  seq: z.number().int(),
  userId: z.uuid().nullable(),
  kind: z.enum(['user', 'system']),
  systemType: z.string().nullable(),
  systemData: z.record(z.string(), z.unknown()).nullable(),
  clientMsgId: z.uuid().nullable(),
  /** 삭제된 메시지는 null (placeholder로 표시, MSG-06) */
  contentJson: Doc.nullable(),
  contentText: z.string(),
  threadRootId: z.uuid().nullable(),
  /** THR-03 스레드 답글을 채널 본문에도 보냄. 채널 타임라인에 넣을지 판단한다 (없으면 false로 본다) */
  alsoSendToChannel: z.boolean().optional(),
  replyCount: z.number().int(),
  /** THR-02 루트 메시지: 최근 참여자 최대 5명 (최근 순) */
  replyParticipantIds: z.array(z.uuid()).max(LIMITS.threadSummaryParticipants).optional(),
  /** THR-02 루트 메시지: 마지막 답글 시각 */
  lastReplyAt: z.iso.datetime().nullable().optional(),
  /** THR-05 루트 메시지: 마지막 답글 seq (스레드 안 읽음 판단) */
  lastReplySeq: z.number().int().nullable().optional(),
  /**
   * MSG-07 리액션 요약 (만든 순서). REST 응답(목록·단건·답글)에는 항상 있고(없으면 []),
   * 이벤트(message.created/updated)에는 없다 — 클라이언트는 기존 값을 유지하고 reaction.* 이벤트로 고친다
   */
  reactions: z.array(ReactionSummaryDto).max(LIMITS.reactionMaxDistinctEmoji).optional(),
  /**
   * FILE-01 첨부 (순서대로, 최대 10개). REST 응답과 message.created/updated 이벤트 모두에 있다(없으면 첨부 없음).
   * 첨부의 처리 상태가 바뀌거나(processing → ready/failed) 첨부를 지우면 message.updated로 다시 온다
   */
  files: z.array(FileDto).max(LIMITS.filesPerMessage).optional(),
  editedAt: z.iso.datetime().nullable(),
  deletedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type MessageDto = z.infer<typeof MessageDto>;

/** GET /channels/:cid/messages (MSG-09). before/after/around 중 하나, 없으면 최신부터 */
export const ListMessagesQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  after: z.coerce.number().int().nonnegative().optional(),
  around: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(LIMITS.messagePageSize),
});
export type ListMessagesQuery = z.input<typeof ListMessagesQuery>;

export const ListMessagesResponse = z.object({
  /** seq 오름차순 */
  messages: z.array(MessageDto),
  hasMoreBefore: z.boolean(),
  hasMoreAfter: z.boolean(),
});
export type ListMessagesResponse = z.infer<typeof ListMessagesResponse>;

/**
 * POST /channels/:cid/messages (MSG-01, THR-01, THR-03).
 * threadRootId가 있으면 스레드 답글. 답글(threadRootId가 있는 메시지)에는 답글을 달 수 없다(THREAD_NESTING_NOT_ALLOWED)
 */
export const SendMessageBody = z
  .object({
    clientMsgId: z.uuid(),
    contentJson: Doc,
    threadRootId: z.uuid().optional(),
    /** THR-03 "채널에도 보내기". threadRootId가 있을 때만 */
    alsoSendToChannel: z.boolean().optional(),
    /**
     * FILE-01 첨부할 파일 (POST /files로 올린 내 파일, 업로드 완료(processing 또는 ready), 아직 어디에도 안 붙음).
     * 파일만 보낼 때는 contentJson에 빈 문단 하나(`{type:'doc',content:[{type:'paragraph'}]}`)를 보낸다
     */
    fileIds: z.array(z.uuid()).max(LIMITS.filesPerMessage).optional(),
  })
  .refine((b) => !b.alsoSendToChannel || !!b.threadRootId, {
    message: '채널에도 보내기는 스레드 답글에만 쓸 수 있습니다',
    path: ['alsoSendToChannel'],
  })
  .refine((b) => !b.fileIds || new Set(b.fileIds).size === b.fileIds.length, {
    message: '같은 파일을 두 번 붙일 수 없습니다',
    path: ['fileIds'],
  });
export type SendMessageBody = z.infer<typeof SendMessageBody>;

/** PATCH /messages/:mid (MSG-05) */
export const EditMessageBody = z.object({ contentJson: Doc });
export type EditMessageBody = z.infer<typeof EditMessageBody>;

/** POST /channels/:cid/read (NOTI-01) — 앞으로만 이동한다 */
export const MarkReadBody = z.object({ seq: z.number().int().nonnegative() });
export type MarkReadBody = z.infer<typeof MarkReadBody>;

export const ReadStateDto = z.object({
  channelId: z.uuid(),
  lastReadSeq: z.number().int(),
  mentionCount: z.number().int(),
});
export type ReadStateDto = z.infer<typeof ReadStateDto>;

/** POST /channels/:cid/unread (NOTI-01 "여기부터 안 읽음으로 표시"): seq 메시지부터 안 읽음. 읽음 위치는 seq - 1이 된다 */
export const MarkUnreadBody = z.object({ seq: z.number().int().positive() });
export type MarkUnreadBody = z.infer<typeof MarkUnreadBody>;

/** POST /workspaces/:wid/read-all (NOTI-01 Shift+Esc) */
export const ReadAllResponse = z.object({ channels: z.array(ReadStateDto) });
export type ReadAllResponse = z.infer<typeof ReadAllResponse>;

// ── 스레드 답글 (THR-01) ──────────────────────────────────

/** GET /messages/:rootId/replies — 기본은 처음부터(오래된 순), after로 이어 받고 before로 위쪽을 받는다 */
export const ListRepliesQuery = z.object({
  after: z.coerce.number().int().nonnegative().optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(LIMITS.threadRepliesPageSize),
});
export type ListRepliesQuery = z.input<typeof ListRepliesQuery>;

/** 내 팔로우 상태 (THR-04). 팔로우한 적 없으면 following=false, lastReadReplySeq=0 */
export const ThreadFollowDto = z.object({
  rootId: z.uuid(),
  following: z.boolean(),
  lastReadReplySeq: z.number().int().nonnegative(),
});
export type ThreadFollowDto = z.infer<typeof ThreadFollowDto>;

export const ListRepliesResponse = z.object({
  /** 삭제된 루트도 placeholder로 온다 (MSG-06, THR-01) */
  root: MessageDto,
  /** seq 오름차순 */
  replies: z.array(MessageDto),
  hasMoreBefore: z.boolean(),
  hasMoreAfter: z.boolean(),
  follow: ThreadFollowDto,
});
export type ListRepliesResponse = z.infer<typeof ListRepliesResponse>;

// ── 리액션 (MSG-07) ──────────────────────────────────────

/** PUT·DELETE /messages/:mid/reactions/:emoji 의 경로 값 (URL 인코딩 해제 후) */
export const ReactionEmojiParam = EmojiShortcode;

/** PUT·DELETE 응답 (멱등). 이미 누른 상태에서 PUT, 안 누른 상태에서 DELETE해도 200 */
export const ReactionResultDto = z.object({
  messageId: z.uuid(),
  emoji: EmojiShortcode,
  /** 이 이모지의 현재 총 개수 (0이면 요약에서 뺀다) */
  count: z.number().int().nonnegative(),
  reactedByMe: z.boolean(),
});
export type ReactionResultDto = z.infer<typeof ReactionResultDto>;

/** GET /messages/:mid/reactions/:emoji/users?cursor= */
export const ReactionUsersQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(LIMITS.reactionUsersPageSize),
});
export type ReactionUsersQuery = z.input<typeof ReactionUsersQuery>;

export const ReactionUsersResponse = z.object({
  /** 누른 순서 */
  userIds: z.array(z.uuid()),
  total: z.number().int().nonnegative(),
  nextCursor: z.string().nullable(),
});
export type ReactionUsersResponse = z.infer<typeof ReactionUsersResponse>;
