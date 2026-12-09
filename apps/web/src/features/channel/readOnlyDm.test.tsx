import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  BootstrapResponse,
  MessageDto,
  SidebarChannelDto,
  UserDto,
  WeaveEvent,
} from '@weave/shared';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import type * as Client from '../../api/client';
import { useSession } from '../../stores/session';
import { useWorkspaces } from '../../stores/workspace';

const api = vi.fn();
vi.mock('../../api/client', async (orig) => ({
  ...(await orig<typeof Client>()),
  api: (...a: unknown[]) => api(...a),
}));
const { ChannelView } = await import('./ChannelView');
const { MessageRow } = await import('./MessageRow');
const { MessageContext } = await import('./MessageContext');
const { noteReadOnlyError } = await import('../../lib/readOnly');

const W = '0190f0b6-0000-7000-8000-00000000000a';
const DM = '0190f0b6-0000-7000-8000-0000000000d1';
const ME = '0190f0b6-0000-7000-8000-000000000001';
const BOB = '0190f0b6-0000-7000-8000-000000000002';
const M1 = '0190f0b6-0000-7000-8000-0000000000e1';

const user = (id: string, name: string): UserDto => ({
  id,
  email: `${name}@sae-a.test`,
  name,
  displayName: null,
  title: null,
  timezone: 'Asia/Seoul',
  avatarUrl: null,
  statusEmoji: null,
  statusText: null,
});
const dm = (readOnlyReason: SidebarChannelDto['readOnlyReason']): SidebarChannelDto => ({
  id: DM,
  workspaceId: W,
  type: 'dm',
  name: null,
  topic: null,
  purpose: null,
  isGeneral: false,
  createdBy: ME,
  archivedAt: null,
  memberCount: 2,
  lastSeq: 1,
  lastMessageAt: null,
  dmUserIds: [ME, BOB],
  readOnlyReason,
  lastUnreadSeq: 1,
  lastReadSeq: 1,
  hasUnread: false,
  mentionCount: 0,
  muted: false,
  notify: 'default',
});
const boot = (reason: SidebarChannelDto['readOnlyReason']): BootstrapResponse => ({
  workspace: {
    id: W,
    name: '세아',
    slug: 'sae-a',
    iconUrl: null,
    role: 'member',
    ownerId: BOB,
    settings: {
      whoCanInvite: 'members',
      whoCanCreateChannels: 'members',
      maxFileSizeMb: 100,
      defaultChannelIds: [],
    },
  },
  me: { userId: ME, role: 'member' },
  channels: [dm(reason)],
  users: [user(ME, '나'), user(BOB, '밥')],
  eventSeq: 1,
});
const message = (over: Partial<MessageDto> = {}): MessageDto => ({
  id: M1,
  channelId: DM,
  seq: 1,
  userId: ME,
  kind: 'user',
  systemType: null,
  systemData: null,
  clientMsgId: null,
  contentJson: {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: '안녕' }] }],
  },
  contentText: '안녕',
  threadRootId: null,
  replyCount: 0,
  reactions: [
    { emoji: 'thumbsup', count: 1, userIds: [BOB] },
    { emoji: 'tada', count: 1, userIds: [ME], reactedByMe: true },
  ],
  editedAt: null,
  deletedAt: null,
  createdAt: '2026-12-09T00:00:00.000Z',
  ...over,
});

const channelUpdated = (seq: number, reason: SidebarChannelDto['readOnlyReason']): WeaveEvent => {
  const { lastUnreadSeq, lastReadSeq, hasUnread, mentionCount, muted, notify, ...channel } =
    dm(reason);
  void [lastUnreadSeq, lastReadSeq, hasUnread, mentionCount, muted, notify];
  return { wid: W, seq, type: 'channel.updated', data: { channel } };
};

const showChannel = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[`/w/${W}/c/${DM}`]}>
        <Routes>
          <Route path="/w/:wid/c/:cid" element={<ChannelView />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  api.mockReset();
  api.mockResolvedValue({ messages: [], hasMoreBefore: false, hasMoreAfter: false });
  useWorkspaces.setState({ byWs: {} });
  useSession.setState({ me: { ...user(ME, '나') } as never });
});

describe('CH-06 비활성화된 멤버와의 DM은 읽기 전용', () => {
  it('CH-06 작성기 자리에 안내를 보이고, channel.updated로 실시간으로 바뀐다', async () => {
    useWorkspaces.getState().load(boot('peer_deactivated'));
    showChannel();
    expect(
      await screen.findByText('비활성화된 멤버와의 대화는 읽기 전용입니다'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: '메시지 입력' })).toBeNull();

    // 상대가 다시 활성화되면 작성기가 돌아온다
    act(() => useWorkspaces.getState().apply(channelUpdated(2, null)));
    await waitFor(() =>
      expect(screen.queryByText('비활성화된 멤버와의 대화는 읽기 전용입니다')).toBeNull(),
    );
    // 나가기는 다른 문구
    act(() => useWorkspaces.getState().apply(channelUpdated(3, 'peer_left')));
    expect(
      await screen.findByText('워크스페이스를 나간 멤버와의 대화는 읽기 전용입니다'),
    ).toBeInTheDocument();
  });

  it('CH-06 같은 channel.updated를 두 번 받아도 결과가 같다 (멱등)', () => {
    useWorkspaces.getState().load(boot(null));
    const e = channelUpdated(2, 'peer_deactivated');
    act(() => useWorkspaces.getState().apply(e));
    act(() => useWorkspaces.getState().apply(e));
    expect(useWorkspaces.getState().byWs[W]!.channels[DM]!.readOnlyReason).toBe('peer_deactivated');
  });

  it('CH-06 서버가 CONVERSATION_READ_ONLY로 거절하면 이벤트를 기다리지 않고 읽기 전용으로 바꾼다', () => {
    useWorkspaces.getState().load(boot(null));
    const handled = noteReadOnlyError(
      W,
      DM,
      new ApiError(403, 'CONVERSATION_READ_ONLY', 'x', { reason: 'peer_left' }),
    );
    expect(handled).toBe(true);
    expect(useWorkspaces.getState().byWs[W]!.channels[DM]!.readOnlyReason).toBe('peer_left');
    expect(noteReadOnlyError(W, DM, new ApiError(403, 'FORBIDDEN', 'x'))).toBe(false);
  });

  it('CH-06 읽기 전용이면 리액션 추가·편집을 숨기고 내 리액션 취소만 남긴다', () => {
    useWorkspaces.getState().load(boot('peer_deactivated'));
    const ws = useWorkspaces.getState().byWs[W]!;
    const ctx = (readOnly: boolean) => ({
      wid: W,
      me: ME,
      timeZone: 'Asia/Seoul',
      users: ws.users,
      channels: ws.channels,
      isMember: true,
      readOnly,
      openThread: () => {},
      react: () => {},
      resolver: {
        meId: ME,
        userName: () => undefined,
        channel: () => null,
        emoji: () => undefined,
      },
    });
    const row = (readOnly: boolean) => (
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <MessageContext.Provider value={ctx(readOnly)}>
            <MessageRow
              message={message()}
              grouped={false}
              users={ws.users}
              me={ME}
              timeZone="Asia/Seoul"
              canDelete
              canMarkUnread
              editing={false}
              highlighted={false}
              onEdit={() => {}}
              onEditDone={() => {}}
              onSaveEdit={() => {}}
              onDelete={() => {}}
              onCopyLink={() => {}}
              onMarkUnread={() => {}}
            />
          </MessageContext.Provider>
        </QueryClientProvider>
      </MemoryRouter>
    );
    const { rerender } = render(row(false));
    const toolbar = () => screen.getByRole('toolbar', { name: '메시지 작업' });
    expect(within(toolbar()).getByRole('button', { name: '편집' })).toBeInTheDocument();
    expect(
      within(toolbar()).getAllByRole('button', { name: /리액션 추가|반응/ }).length,
    ).toBeGreaterThan(0);

    rerender(row(true));
    expect(within(toolbar()).queryByRole('button', { name: '편집' })).toBeNull();
    expect(within(toolbar()).queryByRole('button', { name: /리액션 추가|반응/ })).toBeNull();
    // 삭제·링크 복사는 남는다
    expect(within(toolbar()).getByRole('button', { name: '삭제' })).toBeInTheDocument();
    const reactions = screen.getByRole('group', { name: '리액션 추가' });
    expect(within(reactions).getByRole('button', { name: /:tada:/ })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(within(reactions).getByRole('button', { name: /:thumbsup:/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(within(reactions).queryByRole('button', { name: '리액션 추가' })).toBeNull();
  });
});
