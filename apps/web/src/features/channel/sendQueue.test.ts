import 'fake-indexeddb/auto';
import type { BootstrapResponse, MessageDto } from '@weave/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import type * as Client from '../../api/client';
import { outbox } from '../../lib/outbox';
import { useWorkspaces, type PendingMessage } from '../../stores/workspace';

const post = vi.fn<(path: string, body: { clientMsgId: string }) => Promise<MessageDto>>();
vi.mock('../../api/client', async (orig) => ({
  ...(await orig<typeof Client>()),
  api: (_m: string, path: string, body: { clientMsgId: string }) => post(path, body),
}));
const { enqueue, flush, restore, retry, discard } = await import('./sendQueue');

const W = 'w1';
const C = 'c1';
const ME = 'u-me';
const boot = {
  workspace: { id: W, name: 'x', slug: 'x', iconUrl: null, role: 'member' },
  me: { userId: ME, role: 'member' },
  channels: [],
  users: [],
  eventSeq: 0,
} as unknown as BootstrapResponse;

let n = 0;
const pending = (text: string): PendingMessage => ({
  clientMsgId: `0190f0b6-0000-7000-8000-${String(++n).padStart(12, '0')}`,
  channelId: C,
  userId: ME,
  contentJson: null,
  contentText: text,
  createdAt: new Date(Date.UTC(2026, 11, 8, 0, 0, n)).toISOString(),
  status: 'pending',
});
const serverMsg = (clientMsgId: string, seq: number) =>
  ({ id: `m-${seq}`, channelId: C, seq, clientMsgId, userId: ME }) as MessageDto;
const offline = () => new ApiError(0, 'NETWORK', 'network error');
const pend = () => useWorkspaces.getState().byWs[W]!.pending[C] ?? [];

beforeEach(async () => {
  post.mockReset();
  await outbox.clear();
  useWorkspaces.setState({ byWs: {} });
  useWorkspaces.getState().load(boot);
});

describe('RT-05 오프라인 전송 대기열 (IndexedDB)', () => {
  it('RT-05 오프라인에서 보낸 메시지는 IndexedDB에 남고, 다시 연결되면 같은 clientMsgId로 순서대로 보낸다', async () => {
    post.mockRejectedValue(offline());
    const a = pending('첫째');
    const b = pending('둘째');
    await enqueue(W, a);
    await enqueue(W, b);
    expect((await outbox.list(ME)).map((i) => i.contentText)).toEqual(['첫째', '둘째']);
    // 첫 메시지만 시도해 실패로 보이고, 뒤 메시지는 순서를 지키려고 시도하지 않은 채 "전송 중"으로 남는다
    expect(pend().map((p) => p.status)).toEqual(['failed', 'pending']);
    expect(new Set(post.mock.calls.map(([, body]) => body.clientMsgId))).toEqual(
      new Set([a.clientMsgId]),
    );

    post.mockReset();
    let seq = 0;
    post.mockImplementation(async (_p, body) => serverMsg(body.clientMsgId, ++seq));
    await flush(ME);
    expect(post.mock.calls.map(([, body]) => body.clientMsgId)).toEqual([
      a.clientMsgId,
      b.clientMsgId,
    ]);
    expect(await outbox.list(ME)).toEqual([]);
    expect(pend()).toEqual([]);
  });

  it('RT-05 앞 메시지가 네트워크 오류면 뒤 메시지를 먼저 보내지 않는다 (순서 유지)', async () => {
    const a = pending('a');
    const b = pending('b');
    post.mockRejectedValue(offline());
    await enqueue(W, a);
    post.mockReset();
    post.mockRejectedValueOnce(offline());
    await enqueue(W, b);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]![1].clientMsgId).toBe(a.clientMsgId);
  });

  it('RT-05 새로고침 후에도 대기열이 남아 화면에 되살아나고, 다시 보낸다', async () => {
    post.mockRejectedValue(offline());
    const a = pending('새로고침 전');
    await enqueue(W, a);
    // 새로고침: 메모리 상태가 사라진다
    useWorkspaces.setState({ byWs: {} });
    useWorkspaces.getState().load(boot);
    expect(pend()).toEqual([]);

    post.mockReset();
    post.mockImplementation(async (_p, body) => serverMsg(body.clientMsgId, 1));
    await restore(W, ME);
    expect(post).toHaveBeenCalledOnce();
    expect(post.mock.calls[0]![1].clientMsgId).toBe(a.clientMsgId);
    expect(await outbox.list(ME)).toEqual([]);
  });

  it('MSG-01 서버가 거절한 메시지는 자동으로 다시 보내지 않고, [재전송]은 같은 clientMsgId로 보낸다', async () => {
    const a = pending('거절');
    post.mockRejectedValueOnce(new ApiError(400, 'VALIDATION_FAILED', 'bad'));
    await enqueue(W, a);
    expect(pend()[0]!.status).toBe('failed');
    expect((await outbox.list(ME))[0]!.auto).toBe(false);
    post.mockReset();
    await flush(ME);
    expect(post).not.toHaveBeenCalled();

    post.mockImplementation(async (_p, body) => serverMsg(body.clientMsgId, 1));
    await retry(W, pend()[0]!);
    expect(post.mock.calls[0]![1].clientMsgId).toBe(a.clientMsgId);
    expect(pend()).toEqual([]);
  });

  it('MSG-01 [삭제]하면 대기열과 화면에서 모두 빠진다', async () => {
    post.mockRejectedValue(offline());
    const a = pending('지울 것');
    await enqueue(W, a);
    await discard(W, pend()[0]!);
    expect(pend()).toEqual([]);
    expect(await outbox.list(ME)).toEqual([]);
  });

  it('RT-05 다른 사용자의 대기열은 보내지 않는다', async () => {
    post.mockRejectedValue(offline());
    await enqueue(W, { ...pending('남의 것'), userId: 'someone-else' });
    post.mockReset();
    await flush(ME);
    expect(post).not.toHaveBeenCalled();
    expect(await outbox.list('someone-else')).toHaveLength(1);
  });
});

describe('THR-01 / THR-03 답글 전송', () => {
  it('THR-03 스레드 답글은 threadRootId와 "채널에도 보내기"를 함께 보낸다', async () => {
    post.mockReset();
    post.mockImplementation(async (_p, body) => serverMsg(body.clientMsgId, 1));
    await enqueue(W, { ...pending('답글'), threadRootId: 'root-1', alsoSendToChannel: true });
    expect(post.mock.calls[0]![1]).toMatchObject({
      threadRootId: 'root-1',
      alsoSendToChannel: true,
    });
    await enqueue(W, { ...pending('루트'), alsoSendToChannel: true });
    expect(post.mock.calls[1]![1]).not.toHaveProperty('alsoSendToChannel');
  });
});

describe('MSG-03 브로드캐스트 한도', () => {
  it('MSG-03 @channel이 든 메시지가 429면 자동으로 다시 보내지 않고 이유를 보여준다', async () => {
    post.mockReset();
    post.mockRejectedValueOnce(new ApiError(429, 'RATE_LIMITED', 'slow down'));
    const doc = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'mention', attrs: { kind: 'channel' } }] }],
    } as never;
    await enqueue(W, { ...pending('알림'), contentJson: doc });
    expect(pend()[0]).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('1분에 5번'),
    });
    post.mockReset();
    await flush(ME);
    expect(post).not.toHaveBeenCalled();
  });
});
