import type { BootstrapResponse, MessageDto, WeaveEvent } from '@weave/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { useWorkspaces } from './workspace';

const W = '0190f0b6-0000-7000-8000-00000000000a';
const ME = '0190f0b6-0000-7000-8000-000000000001';
const OTHER = '0190f0b6-0000-7000-8000-000000000002';
const C = '0190f0b6-0000-7000-8000-0000000000c1';

const channel = {
  id: C,
  workspaceId: W,
  type: 'public' as const,
  name: 'general',
  topic: null,
  purpose: null,
  isGeneral: true,
  createdBy: ME,
  archivedAt: null,
  memberCount: 2,
  lastSeq: 1,
  lastMessageAt: null,
  dmUserIds: null,
};
const boot: BootstrapResponse = {
  workspace: { id: W, name: '세아', slug: 'sae-a', iconUrl: null, role: 'owner' },
  me: { userId: ME, role: 'owner' },
  channels: [
    {
      ...channel,
      lastUnreadSeq: 1,
      lastReadSeq: 1,
      hasUnread: false,
      mentionCount: 0,
      muted: false,
      notify: 'default',
    },
  ],
  users: [],
  eventSeq: 10,
};
const message = (seq: number, userId: string, extra: Partial<MessageDto> = {}): MessageDto => ({
  id: `0190f0b6-0000-7000-8000-${String(seq).padStart(12, '0')}`,
  channelId: C,
  seq,
  userId,
  kind: 'user',
  systemType: null,
  systemData: null,
  clientMsgId: null,
  contentJson: null,
  contentText: `m${seq}`,
  threadRootId: null,
  replyCount: 0,
  editedAt: null,
  deletedAt: null,
  createdAt: new Date().toISOString(),
  ...extra,
});
const ev = (seq: number, e: Omit<WeaveEvent, 'wid' | 'seq'>) =>
  ({ wid: W, seq, ...e }) as WeaveEvent;
const ws = () => useWorkspaces.getState().byWs[W]!;

beforeEach(() => {
  useWorkspaces.setState({ byWs: {} });
  useWorkspaces.getState().load(boot);
  useWorkspaces
    .getState()
    .setMessages(W, C, { messages: [], hasMoreBefore: false, hasMoreAfter: false }, 'replace');
});

describe('실시간 이벤트 반영 (04 §7.5)', () => {
  it('RT-03 같은 이벤트를 두 번 받아도 결과가 같다 (멱등)', () => {
    const e = ev(11, { type: 'message.created', data: { message: message(2, OTHER) } });
    useWorkspaces.getState().apply(e);
    const once = ws();
    useWorkspaces.getState().apply(e);
    expect(ws()).toBe(once);
    expect(ws().messages[C]!.items).toHaveLength(1);
  });

  it('RT-03 커서보다 오래된 이벤트는 무시한다', () => {
    useWorkspaces
      .getState()
      .apply(ev(9, { type: 'message.created', data: { message: message(2, OTHER) } }));
    expect(ws().messages[C]!.items).toHaveLength(0);
  });

  it('NOTI-01 다른 사람 메시지는 안 읽음, 내 메시지는 안 읽음이 아니다', () => {
    useWorkspaces
      .getState()
      .apply(ev(11, { type: 'message.created', data: { message: message(2, OTHER) } }));
    expect(ws().channels[C]!.hasUnread).toBe(true);
    useWorkspaces
      .getState()
      .apply(ev(12, { type: 'message.created', data: { message: message(3, ME) } }));
    expect(ws().channels[C]).toMatchObject({ hasUnread: false, lastReadSeq: 3 });
  });

  it('MSG-01 서버 이벤트가 오면 같은 clientMsgId의 전송 중 항목을 지운다', () => {
    useWorkspaces.getState().addPending(W, {
      clientMsgId: 'cm-1',
      channelId: C,
      userId: ME,
      contentJson: null,
      contentText: 'hi',
      createdAt: new Date().toISOString(),
      status: 'pending',
    });
    useWorkspaces.getState().apply(
      ev(11, {
        type: 'message.created',
        data: { message: message(2, ME, { clientMsgId: 'cm-1' }) },
      }),
    );
    expect(ws().pending[C]).toEqual([]);
    expect(ws().messages[C]!.items.map((m) => m.seq)).toEqual([2]);
  });

  it('MSG-06 답글 없는 메시지 삭제(hard)는 목록에서 빼고, 아니면 placeholder로 바꾼다', () => {
    useWorkspaces
      .getState()
      .apply(ev(11, { type: 'message.created', data: { message: message(2, OTHER) } }));
    useWorkspaces
      .getState()
      .apply(ev(12, { type: 'message.created', data: { message: message(3, OTHER) } }));
    useWorkspaces.getState().apply(
      ev(13, {
        type: 'message.deleted',
        data: { message: message(2, OTHER, { deletedAt: 'x' }), hard: true },
      }),
    );
    useWorkspaces.getState().apply(
      ev(14, {
        type: 'message.deleted',
        data: { message: message(3, OTHER, { deletedAt: 'x', contentText: '' }), hard: false },
      }),
    );
    expect(ws().messages[C]!.items.map((m) => [m.seq, m.deletedAt])).toEqual([[3, 'x']]);
  });

  it('CH-04 내가 추가되면 사이드바에 생기고, 내가 나가면 빠진다', () => {
    const c2 = {
      ...channel,
      id: '0190f0b6-0000-7000-8000-0000000000c2',
      name: 'new',
      isGeneral: false,
    };
    useWorkspaces
      .getState()
      .apply(ev(11, { type: 'channel.member_joined', data: { channel: c2, userIds: [ME] } }));
    expect(ws().channels[c2.id]?.name).toBe('new');
    useWorkspaces
      .getState()
      .apply(ev(12, { type: 'channel.member_left', data: { channel: c2, userIds: [ME] } }));
    expect(ws().channels[c2.id]).toBeUndefined();
  });

  it('CH-05 보관된 채널은 사이드바에서 빠진다', () => {
    useWorkspaces
      .getState()
      .apply(
        ev(11, { type: 'channel.archived', data: { channel: { ...channel, archivedAt: 'x' } } }),
      );
    expect(ws().channels[C]).toBeUndefined();
  });

  it('NOTI-01 다른 기기에서 읽으면 안 읽음 표시가 사라진다 (read_state.updated)', () => {
    useWorkspaces
      .getState()
      .apply(ev(11, { type: 'message.created', data: { message: message(2, OTHER) } }));
    useWorkspaces.getState().apply(
      ev(12, {
        type: 'read_state.updated',
        data: { channelId: C, lastReadSeq: 2, mentionCount: 0 },
      }),
    );
    expect(ws().channels[C]!.hasUnread).toBe(false);
  });

  it('NOTI-01 read_state.updated는 권위 있는 값: 읽음 위치를 뒤로도 옮긴다 (안 읽음으로 표시)', () => {
    const st = useWorkspaces.getState();
    st.apply(ev(11, { type: 'message.created', data: { message: message(2, OTHER) } }));
    st.apply(ev(12, { type: 'message.created', data: { message: message(3, OTHER) } }));
    st.apply(
      ev(13, {
        type: 'read_state.updated',
        data: { channelId: C, lastReadSeq: 3, mentionCount: 0 },
      }),
    );
    expect(ws().channels[C]).toMatchObject({ lastReadSeq: 3, hasUnread: false });
    // 다른 기기에서 seq 2부터 안 읽음으로 표시 → 읽음 위치 1
    st.apply(
      ev(14, {
        type: 'read_state.updated',
        data: { channelId: C, lastReadSeq: 1, mentionCount: 0 },
      }),
    );
    expect(ws().channels[C]).toMatchObject({ lastReadSeq: 1, hasUnread: true });
  });

  it('NOTI-01 같은 read_state 이벤트를 다시 받거나 오래된 이벤트가 오면 무시한다 (최신이 이긴다)', () => {
    const st = useWorkspaces.getState();
    st.apply(ev(11, { type: 'message.created', data: { message: message(2, OTHER) } }));
    const back = ev(12, {
      type: 'read_state.updated',
      data: { channelId: C, lastReadSeq: 1, mentionCount: 2 },
    });
    const fwd = ev(13, {
      type: 'read_state.updated',
      data: { channelId: C, lastReadSeq: 2, mentionCount: 0 },
    });
    st.apply(back);
    st.apply(fwd);
    const after = ws();
    st.apply(back); // 재연결 재전송으로 다시 와도
    st.apply(fwd);
    expect(ws()).toBe(after);
    expect(ws().channels[C]).toMatchObject({ lastReadSeq: 2, mentionCount: 0, hasUnread: false });
  });

  it('NOTI-01 /unread 응답(authoritative)은 뒤로 옮기고, 일반 반영은 앞으로만', () => {
    const st = useWorkspaces.getState();
    st.apply(ev(11, { type: 'message.created', data: { message: message(2, OTHER) } }));
    st.setReadState(W, C, 2);
    st.setReadState(W, C, 1);
    expect(ws().channels[C]!.lastReadSeq).toBe(2);
    st.setReadState(W, C, 1, 0, true);
    expect(ws().channels[C]).toMatchObject({ lastReadSeq: 1, hasUnread: true });
  });

  it('NOTI-01 Shift+Esc 낙관적 처리: 모든 대화방을 읽음, 멘션 0', () => {
    const st = useWorkspaces.getState();
    st.apply(ev(11, { type: 'message.created', data: { message: message(2, OTHER) } }));
    st.setReadState(W, C, 1, 5, true);
    st.markAllReadLocal(W);
    expect(ws().channels[C]).toMatchObject({ lastReadSeq: 2, mentionCount: 0, hasUnread: false });
  });

  it('CH-08 channel.prefs_updated로 음소거·알림 설정이 다른 기기에도 반영된다', () => {
    useWorkspaces.getState().apply(
      ev(11, {
        type: 'channel.prefs_updated',
        data: { channelId: C, muted: true, notify: 'mentions' },
      }),
    );
    expect(ws().channels[C]).toMatchObject({ muted: true, notify: 'mentions' });
    useWorkspaces.getState().setPrefs(W, C, { muted: false });
    expect(ws().channels[C]!.muted).toBe(false);
  });

  it('RT-05 같은 clientMsgId의 전송 대기 항목은 한 번만 들어간다 (복원 중복 방지)', () => {
    const p = {
      clientMsgId: 'cm-2',
      channelId: C,
      userId: ME,
      contentJson: null,
      contentText: 'hi',
      createdAt: new Date().toISOString(),
      status: 'pending' as const,
    };
    useWorkspaces.getState().addPending(W, p);
    useWorkspaces.getState().addPending(W, p);
    expect(ws().pending[C]).toHaveLength(1);
  });
});
