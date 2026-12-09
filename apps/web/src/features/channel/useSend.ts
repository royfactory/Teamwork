import type { Doc, FileDto } from '@weave/shared';
import { docToPlainText } from '@weave/shared';
import { useCallback } from 'react';
import { uuidv7 } from 'uuidv7';
import type { PendingMessage } from '../../stores/workspace';
import { discard as discardQueued, enqueue, retry as retryQueued } from './sendQueue';

/** MSG-01 낙관적 전송: 바로 "전송 중"으로 보여주고, 서버 응답(또는 WS 이벤트)이 오면 확정한다 */
export function useSend(wid: string, cid: string, me: string, threadRootId: string | null = null) {
  const send = useCallback(
    (doc: Doc, opts: { alsoSendToChannel?: boolean; files?: FileDto[] } = {}) => {
      const p: PendingMessage = {
        clientMsgId: uuidv7(),
        channelId: cid,
        userId: me,
        contentJson: doc,
        contentText: docToPlainText(doc),
        createdAt: new Date().toISOString(),
        status: 'pending',
        threadRootId,
        alsoSendToChannel: !!(threadRootId && opts.alsoSendToChannel),
        ...(opts.files?.length ? { files: opts.files } : {}),
      };
      void enqueue(wid, p);
    },
    [wid, cid, me, threadRootId],
  );
  const retry = useCallback((p: PendingMessage) => void retryQueued(wid, p), [wid]);
  const discard = useCallback((p: PendingMessage) => void discardQueued(wid, p), [wid]);
  return { send, retry, discard };
}
