import type { messages } from '@weave/db';
import { Doc, type MessageDto } from '@weave/shared';

export type MessageRow = typeof messages.$inferSelect;

export function toMessageDto(m: MessageRow): MessageDto {
  const deleted = m.deletedAt !== null;
  return {
    id: m.id,
    channelId: m.channelId,
    seq: m.seq,
    userId: m.userId,
    kind: m.kind,
    systemType: m.systemType,
    systemData: (m.systemData as Record<string, unknown> | null) ?? null,
    clientMsgId: m.clientMsgId,
    // 삭제된 메시지는 본문을 내보내지 않는다 (MSG-06). 저장된 값이 깨져 있어도 화면을 깨지 않게 다시 검증한다
    contentJson:
      deleted || m.contentJson == null ? null : (Doc.safeParse(m.contentJson).data ?? null),
    contentText: deleted ? '' : m.contentText,
    threadRootId: m.threadRootId,
    alsoSendToChannel: m.alsoSendToChannel,
    replyCount: m.replyCount,
    replyParticipantIds: m.replyParticipantIds ?? [],
    lastReplyAt: m.lastReplyAt?.toISOString() ?? null,
    lastReplySeq: m.lastReplySeq ?? null,
    editedAt: m.editedAt?.toISOString() ?? null,
    deletedAt: m.deletedAt?.toISOString() ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}
