import { docMentions, type MessageDto } from '@weave/shared';
import { errorText, t } from '../../i18n';
import { api, ApiError } from '../../api/client';
import { noteReadOnlyError } from '../../lib/readOnly';
import { outbox, type OutboxItem } from '../../lib/outbox';
import { useSession } from '../../stores/session';
import { useWorkspaces, type PendingMessage } from '../../stores/workspace';

// MSG-01 / RT-05 전송 대기열 (04 §7.6)
// 1. 보낼 메시지는 먼저 IndexedDB 대기열에 넣고 화면에는 "전송 중"으로 보여준다
// 2. 대기열은 하나의 실행기(flush)가 보낸 순서대로 하나씩 보낸다. 앞 메시지가 네트워크 오류면 멈춘다(순서 유지)
// 3. 다시 연결되면(WS open, online) flush를 다시 돌린다. 같은 clientMsgId로 보내므로 서버가 중복을 막는다
// 4. 서버가 거절하면(4xx) 그 메시지만 실패로 두고 다음 메시지를 보낸다. [재전송]은 같은 clientMsgId로 다시 넣는다
// 5. 새로고침 후에는 워크스페이스를 불러올 때 restore로 대기열을 화면에 되살리고 다시 보낸다

const toPending = (i: OutboxItem, status: PendingMessage['status']): PendingMessage => ({
  clientMsgId: i.clientMsgId,
  channelId: i.channelId,
  userId: i.userId,
  contentJson: i.contentJson,
  contentText: i.contentText,
  createdAt: i.createdAt,
  status,
  threadRootId: i.threadRootId ?? null,
  alsoSendToChannel: !!i.alsoSendToChannel,
  ...(i.files?.length ? { files: i.files } : {}),
});
const toItem = (wid: string, p: PendingMessage, auto: boolean): OutboxItem => ({
  clientMsgId: p.clientMsgId,
  userId: p.userId,
  wid,
  channelId: p.channelId,
  contentJson: p.contentJson,
  contentText: p.contentText,
  createdAt: p.createdAt,
  auto,
  threadRootId: p.threadRootId ?? null,
  alsoSendToChannel: !!p.alsoSendToChannel,
  ...(p.files?.length ? { files: p.files } : {}),
});

type Result = 'sent' | 'network' | 'rejected';

async function deliver(i: OutboxItem): Promise<Result> {
  const s = useWorkspaces.getState();
  s.setPendingStatus(i.wid, i.channelId, i.clientMsgId, 'pending');
  try {
    const m = await api<MessageDto>(
      'POST',
      `/workspaces/${i.wid}/channels/${i.channelId}/messages`,
      {
        clientMsgId: i.clientMsgId,
        contentJson: i.contentJson,
        ...(i.threadRootId ? { threadRootId: i.threadRootId } : {}),
        ...(i.threadRootId && i.alsoSendToChannel ? { alsoSendToChannel: true } : {}),
        ...(i.files?.length ? { fileIds: i.files.map((f) => f.id) } : {}),
      },
    );
    await outbox.remove(i.clientMsgId);
    useWorkspaces.getState().upsertMessage(i.wid, m);
    return 'sent';
  } catch (e) {
    if (e instanceof ApiError && e.isNetwork) {
      useWorkspaces.getState().setPendingStatus(i.wid, i.channelId, i.clientMsgId, 'failed');
      return 'network';
    }
    // CH-06 읽기 전용 DM이면 작성기를 바로 안내로 바꾼다
    noteReadOnlyError(i.wid, i.channelId, e);
    // 거절(4xx)은 자동으로 다시 보내지 않는다. @channel·@here 분당 한도(429)는 따로 안내
    const broadcast =
      e instanceof ApiError &&
      e.code === 'RATE_LIMITED' &&
      !!i.contentJson &&
      (docMentions(i.contentJson).channel || docMentions(i.contentJson).here);
    useWorkspaces
      .getState()
      .setPendingStatus(
        i.wid,
        i.channelId,
        i.clientMsgId,
        'failed',
        broadcast ? t('broadcast.rateLimited') : errorText(e),
      );
    // 사용자가 그사이 삭제했으면 다시 넣지 않는다
    if (await outbox.get(i.clientMsgId)) await outbox.put({ ...i, auto: false });
    return 'rejected';
  }
}

let running: Promise<void> | null = null;
let again = false;

/** 대기열을 보낸 순서대로 보낸다. 이미 도는 중이면 끝난 뒤 한 번 더 돈다 */
export function flush(userId = useSession.getState().me?.id): Promise<void> {
  if (!userId) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      for (const item of await outbox.list(userId)) {
        if (!item.auto) continue;
        if ((await deliver(item)) === 'network') {
          again = false; // 오프라인: 다시 연결되면 flush가 다시 불린다
          return;
        }
      }
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

export async function enqueue(wid: string, p: PendingMessage): Promise<void> {
  useWorkspaces.getState().addPending(wid, p);
  await outbox.put(toItem(wid, p, true));
  await flush(p.userId);
}

/** [재전송]: 같은 clientMsgId로 대기열에 다시 넣는다 */
export async function retry(wid: string, p: PendingMessage): Promise<void> {
  await outbox.put(toItem(wid, p, true));
  await flush(p.userId);
}

export async function discard(wid: string, p: PendingMessage): Promise<void> {
  await outbox.remove(p.clientMsgId);
  useWorkspaces.getState().removePending(wid, p.channelId, p.clientMsgId);
}

/** 새로고침 후: 이 워크스페이스의 대기열을 화면에 되살리고 보낸다 */
export async function restore(wid: string, userId: string): Promise<void> {
  const items = (await outbox.list(userId)).filter((i) => i.wid === wid);
  const s = useWorkspaces.getState();
  for (const i of items) s.addPending(wid, toPending(i, i.auto ? 'pending' : 'failed'));
  if (items.some((i) => i.auto)) await flush(userId);
}
