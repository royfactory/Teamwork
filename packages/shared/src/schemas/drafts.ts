import { z } from 'zod';
import { Doc } from './doc.js';

// 임시 저장 (MSG-10). 대화방 입력창과 스레드 입력창을 따로 보관한다. 서버에 저장해 기기 간에 동기화한다

export const DraftDto = z.object({
  channelId: z.uuid(),
  /** null이면 대화방 입력창, 값이 있으면 그 스레드의 입력창 */
  threadRootId: z.uuid().nullable(),
  contentJson: Doc,
  updatedAt: z.iso.datetime(),
});
export type DraftDto = z.infer<typeof DraftDto>;

/**
 * PUT /channels/:cid/draft — 저장(덮어쓰기). 내용이 비면 클라이언트는 DELETE를 보낸다.
 * 메시지를 보내면 서버가 해당 임시 저장을 지우고 draft.updated(draft: null)를 낸다
 */
export const PutDraftBody = z.object({
  threadRootId: z.uuid().nullable().optional(),
  contentJson: Doc,
});
export type PutDraftBody = z.infer<typeof PutDraftBody>;

/** DELETE /channels/:cid/draft?threadRootId= */
export const DeleteDraftQuery = z.object({ threadRootId: z.uuid().optional() });
export type DeleteDraftQuery = z.input<typeof DeleteDraftQuery>;

/** draft.updated 이벤트 (본인의 다른 기기). draft가 null이면 지워졌다 */
export const DraftUpdatedPayload = z.object({
  channelId: z.uuid(),
  threadRootId: z.uuid().nullable(),
  draft: DraftDto.nullable(),
});
export type DraftUpdatedPayload = z.infer<typeof DraftUpdatedPayload>;
