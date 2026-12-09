import { channelMembers, channels, drafts, files, messages, threadFollowers } from '@weave/db';
import type { Doc, DocMentions, FileDto } from '@weave/shared';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { Tx } from '../../common/db/tx.js';
import { DomainError } from '../../common/errors/domain-error.js';
import type { EventBuffer } from '../../realtime/publisher/publisher.js';
import { syncMentions } from './mentions.js';
import { assertConversationWritable } from '../channels/channel.repo.js';
import { toFileDto } from '../files/file.repo.js';
import { toMessageDto, type MessageRow } from './message.mapper.js';

export type SystemType =
  | 'member_joined'
  | 'member_left'
  | 'topic_changed'
  | 'purpose_changed'
  | 'renamed'
  | 'archived'
  | 'unarchived'
  | 'made_private';

interface Base {
  wid: string;
  channelId: string;
}
type UserMessage = Base & {
  kind: 'user';
  userId: string;
  clientMsgId: string;
  /** prepareDoc()을 거친 문서 (label을 서버가 다시 씀) */
  contentJson: Doc;
  contentText: string;
  hasLinks: boolean;
  /** prepareDoc()이 돌려준 멘션 (워크스페이스 활성 멤버만) */
  mentions: DocMentions;
  /** THR-01 스레드 답글이면 루트 ID (서비스가 루트를 검증한 뒤 넘긴다) */
  threadRootId?: string | null | undefined;
  /** THR-03 */
  alsoSendToChannel?: boolean | undefined;
  /** FILE-01 붙일 내 파일 (업로드 완료, 미첨부). 하나라도 못 붙이면 FILE_NOT_ATTACHABLE로 전체를 되돌린다 */
  fileIds?: string[] | undefined;
};
type SystemMessage = Base & {
  kind: 'system';
  systemType: SystemType;
  systemData: Record<string, unknown>;
};

/** notify.message 작업 페이로드 (jobs/notify.ts) */
export interface NotifyMessageJob {
  messageId: string;
  /** 알릴 멘션 = 이 메시지에서 한 번도 알리지 않은 대상 (message_mentions.notified_at, MSG-03/05) */
  mentions: DocMentions;
  edited: boolean;
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

/** MSG-10 보낸 입력창(대화방 또는 스레드)의 임시 저장을 지우고 다른 기기에 알린다 */
export async function clearDraft(
  tx: Tx,
  events: EventBuffer,
  wid: string,
  userId: string,
  channelId: string,
  threadRootId: string | null,
): Promise<boolean> {
  const gone = await tx
    .delete(drafts)
    .where(
      and(
        eq(drafts.workspaceId, wid),
        eq(drafts.userId, userId),
        eq(drafts.channelId, channelId),
        sql`COALESCE(${drafts.threadRootId}, ${ZERO_UUID}::uuid) = COALESCE(${threadRootId}::uuid, ${ZERO_UUID}::uuid)`,
      ),
    )
    .returning({ channelId: drafts.channelId });
  if (gone.length === 0) return false;
  events.emit(
    wid,
    'draft.updated',
    { kind: 'user', userId },
    { channelId, threadRootId, draft: null },
  );
  return true;
}

/**
 * 대화방 메시지 쓰기의 유일한 경로 (05 §4.1).
 * - seq는 channels 행 UPDATE ... RETURNING으로만 발급한다 (행 락 = 대화방 안 순서 보장)
 * - 안 읽음으로 칠 메시지(루트 메시지와 "채널에도 보내기" 답글)만 last_unread_seq를 올린다. 시스템 메시지는 올리지 않는다 (04 §5.2)
 * - 채널 본문에 보이는 메시지를 보냈으면 보낸 사람의 읽음 위치를 함께 올린다 (스레드에만 단 답글은 채널 읽음과 무관)
 * - 스레드 답글이면 루트 요약(답글 수, 참여자, 마지막 답글)을 갱신하고 자동 팔로우한다 (THR-02, THR-04)
 * - 멘션 저장, 임시 저장 삭제, 알림 작업(notify.message) 등록을 같은 트랜잭션에서 한다
 */
export async function writeMessage(
  tx: Tx,
  events: EventBuffer,
  input: UserMessage | SystemMessage,
): Promise<MessageRow> {
  const rootId = input.kind === 'user' ? (input.threadRootId ?? null) : null;
  const alsoSend = input.kind === 'user' && !!rootId && !!input.alsoSendToChannel;
  const countsUnread = input.kind === 'user' && (!rootId || alsoSend);
  const [ch] = await tx
    .update(channels)
    .set({
      lastSeq: sql`${channels.lastSeq} + 1`,
      ...(countsUnread
        ? { lastUnreadSeq: sql`${channels.lastSeq} + 1`, lastMessageAt: new Date() }
        : {}),
    })
    .where(and(eq(channels.id, input.channelId), eq(channels.workspaceId, input.wid)))
    .returning({ seq: channels.lastSeq, archivedAt: channels.archivedAt, type: channels.type });
  if (!ch) throw new DomainError('NOT_FOUND');
  if (input.kind === 'user' && ch.archivedAt) throw new DomainError('CHANNEL_ARCHIVED');
  // CH-06 보내기·답글·첨부는 모두 여기를 지난다 (채널 행 락을 잡은 뒤 판단)
  if (input.kind === 'user')
    await assertConversationWritable(tx, input.wid, { id: input.channelId, type: ch.type });

  const [row] = await tx
    .insert(messages)
    .values(
      input.kind === 'user'
        ? {
            id: uuidv7(),
            workspaceId: input.wid,
            channelId: input.channelId,
            seq: ch.seq,
            userId: input.userId,
            kind: 'user',
            clientMsgId: input.clientMsgId,
            threadRootId: rootId,
            alsoSendToChannel: alsoSend,
            contentJson: input.contentJson,
            contentText: input.contentText,
            hasLinks: input.hasLinks,
            hasFiles: (input.fileIds?.length ?? 0) > 0,
          }
        : {
            id: uuidv7(),
            workspaceId: input.wid,
            channelId: input.channelId,
            seq: ch.seq,
            userId: null,
            kind: 'system',
            systemType: input.systemType,
            systemData: input.systemData,
            contentText: '',
          },
    )
    .returning();
  if (!row) throw new Error('message insert failed');

  let attachedFiles: FileDto[] = [];
  if (input.kind === 'user') {
    const sameMember = and(
      eq(channelMembers.workspaceId, input.wid),
      eq(channelMembers.channelId, input.channelId),
      eq(channelMembers.userId, input.userId),
    );
    if (countsUnread)
      await tx
        .update(channelMembers)
        .set({
          lastReadSeq: sql`GREATEST(${channelMembers.lastReadSeq}, ${ch.seq})`,
          hiddenAt: null,
        })
        .where(sameMember);
    else await tx.update(channelMembers).set({ hiddenAt: null }).where(sameMember);

    attachedFiles = await attachFiles(tx, input, row);
    const toNotify = await syncMentions(tx, input.wid, row.id, input.mentions);
    if (rootId) await updateThreadOnReply(tx, events, input, row, input.mentions);
    await clearDraft(tx, events, input.wid, input.userId, input.channelId, rootId);
    events.job(input.wid, 'notify.message', {
      messageId: row.id,
      mentions: toNotify,
      edited: false,
    } satisfies NotifyMessageJob);
  }
  events.emit(
    input.wid,
    'message.created',
    { kind: 'channel', channelId: input.channelId },
    {
      message: { ...toMessageDto(row), ...(attachedFiles.length ? { files: attachedFiles } : {}) },
    },
  );
  return row;
}

/** FILE-01 업로드한 사람의, 업로드가 끝났고(processing·ready) 아직 어디에도 안 붙은 첨부만 붙인다. 순서는 fileIds 순 */
async function attachFiles(tx: Tx, input: UserMessage, row: MessageRow): Promise<FileDto[]> {
  const ids = input.fileIds ?? [];
  if (ids.length === 0) return [];
  const attached = await tx
    .update(files)
    .set({
      messageId: row.id,
      channelId: input.channelId,
      attachedAt: new Date(),
      sortOrder: sql`array_position(ARRAY[${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )}]::uuid[], ${files.id})`,
    })
    .where(
      and(
        eq(files.workspaceId, input.wid),
        inArray(files.id, ids),
        eq(files.uploaderId, input.userId),
        eq(files.purpose, 'attachment'),
        isNull(files.messageId),
        isNull(files.deletedAt),
        inArray(files.status, ['processing', 'ready']),
      ),
    )
    .returning();
  if (attached.length !== ids.length) {
    const ok = new Set(attached.map((f) => f.id));
    throw new DomainError('FILE_NOT_ATTACHABLE', '붙일 수 없는 파일이 있습니다', {
      fileIds: ids.filter((id) => !ok.has(id)),
    });
  }
  return attached.sort((a, b) => a.sortOrder - b.sortOrder).map(toFileDto);
}

/** THR-02 루트 요약 갱신 + THR-04 자동 팔로우 (05 §4.1 4단계) */
async function updateThreadOnReply(
  tx: Tx,
  events: EventBuffer,
  input: UserMessage,
  reply: MessageRow,
  mentions: DocMentions,
) {
  const rootId = reply.threadRootId!;
  // 참여자: 이번 작성자를 맨 뒤로 옮기고 최근 5명만 남긴다 (오래된 → 최근)
  const parts = sql`array_append(array_remove(${messages.replyParticipantIds}, ${input.userId}::uuid), ${input.userId}::uuid)`;
  const [root] = await tx
    .update(messages)
    .set({
      replyCount: sql`${messages.replyCount} + 1`,
      lastReplyAt: reply.createdAt,
      lastReplySeq: reply.seq,
      replyParticipantIds: sql`(${parts})[greatest(cardinality(${parts}) - 4, 1):]`,
    })
    .where(and(eq(messages.workspaceId, input.wid), eq(messages.id, rootId)))
    .returning();
  if (!root) throw new DomainError('NOT_FOUND');

  // 자동 팔로우: 루트 작성자, 답글 작성자, 스레드에서 멘션된 대화방 멤버. 직접 해제한 행(following=false)은 그대로 둔다
  const mentionedMembers =
    mentions.userIds.length > 0
      ? (
          await tx
            .select({ userId: channelMembers.userId })
            .from(channelMembers)
            .where(
              and(
                eq(channelMembers.workspaceId, input.wid),
                eq(channelMembers.channelId, input.channelId),
                isNull(channelMembers.leftAt),
                inArray(channelMembers.userId, mentions.userIds),
              ),
            )
        ).map((r) => r.userId)
      : [];
  const autoFollow = [
    ...new Set([...(root.userId ? [root.userId] : []), ...mentionedMembers]),
  ].filter((u) => u !== input.userId);
  if (autoFollow.length > 0)
    await tx
      .insert(threadFollowers)
      .values(
        autoFollow.map((userId) => ({
          threadRootId: rootId,
          userId,
          workspaceId: input.wid,
          lastReplyAt: reply.createdAt,
        })),
      )
      .onConflictDoNothing();
  // 답글 작성자: 자기 답글까지 읽은 것으로 한다
  await tx
    .insert(threadFollowers)
    .values({
      threadRootId: rootId,
      userId: input.userId,
      workspaceId: input.wid,
      lastReadReplySeq: reply.seq,
      lastReplyAt: reply.createdAt,
    })
    .onConflictDoUpdate({
      target: [threadFollowers.threadRootId, threadFollowers.userId],
      set: {
        lastReadReplySeq: sql`GREATEST(${threadFollowers.lastReadReplySeq}, ${reply.seq})`,
        updatedAt: new Date(),
      },
    });
  // 스레드 모아보기 정렬용 비정규화 (05 §3.5)
  await tx
    .update(threadFollowers)
    .set({ lastReplyAt: reply.createdAt })
    .where(
      and(eq(threadFollowers.workspaceId, input.wid), eq(threadFollowers.threadRootId, rootId)),
    );

  events.emit(
    input.wid,
    'thread.updated',
    { kind: 'channel', channelId: input.channelId },
    threadSummary(root),
  );
}

export function threadSummary(root: MessageRow) {
  return {
    rootId: root.id,
    channelId: root.channelId,
    replyCount: root.replyCount,
    replyParticipantIds: root.replyParticipantIds ?? [],
    lastReplyAt: root.lastReplyAt?.toISOString() ?? null,
    lastReplySeq: root.lastReplySeq ?? null,
  };
}
