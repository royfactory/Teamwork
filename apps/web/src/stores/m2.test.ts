import type { WeaveEvent, BootstrapResponse, MessageDto } from '@weave/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyReaction, inTimeline } from './messages';
import { draftKey, useWorkspaces } from './workspace';

const W = '0190f0b6-0000-7000-8000-00000000000a';
const ME = '0190f0b6-0000-7000-8000-000000000001';
const BOB = '0190f0b6-0000-7000-8000-000000000002';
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
const boot = {
  workspace: { id: W, name: 'w', slug: 'w', iconUrl: null, role: 'member' },
  me: { userId: ME, role: 'member', manualAway: true },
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
  threads: { unreadCount: 2 },
  activity: { unreadCount: 3 },
  drafts: [
    {
      channelId: C,
      threadRootId: null,
      contentJson: { type: 'doc', content: [{ type: 'paragraph' }] },
      updatedAt: 'x',
    },
  ],
  eventSeq: 10,
} as unknown as BootstrapResponse;
let n = 0;
const msg = (p: Partial<MessageDto> = {}): MessageDto => ({
  id: `0190f0b6-0000-7000-8000-${String(++n).padStart(12, '0')}`,
  channelId: C,
  seq: n + 1,
  userId: BOB,
  kind: 'user',
  systemType: null,
  systemData: null,
  clientMsgId: null,
  contentJson: null,
  contentText: 'x',
  threadRootId: null,
  replyCount: 0,
  editedAt: null,
  deletedAt: null,
  createdAt: new Date().toISOString(),
  ...p,
});
let seq = 10;
const ev = (e: Omit<WeaveEvent, 'wid' | 'seq'>) => ({ wid: W, seq: ++seq, ...e }) as WeaveEvent;
const ws = () => useWorkspaces.getState().byWs[W]!;
const apply = (e: Omit<WeaveEvent, 'wid' | 'seq'>) => useWorkspaces.getState().apply(ev(e));

beforeEach(() => {
  seq = 10;
  useWorkspaces.setState({ byWs: {} });
  useWorkspaces.getState().load(boot);
  useWorkspaces
    .getState()
    .setMessages(W, C, { messages: [], hasMoreBefore: false, hasMoreAfter: false }, 'replace');
});

describe('M2 bootstrap', () => {
  it('THR-05·NOTI-02·MSG-10·PRES-01 bootstrap의 수·임시 저장·수동 자리비움을 받는다', () => {
    expect(ws()).toMatchObject({ threadUnread: 2, activityUnread: 3, manualAway: true });
    expect(ws().drafts[draftKey(C, null)]).toBeDefined();
  });
});

describe('THR-01 / THR-03 타임라인 포함', () => {
  it('THR-01 답글 message.created는 채널 목록에 넣지 않고 안 읽음도 만들지 않는다. 채널에도 보낸 답글은 넣는다', () => {
    const root = msg();
    apply({ type: 'message.created', data: { message: root } });
    apply({ type: 'message.created', data: { message: msg({ threadRootId: root.id }) } });
    expect(ws().messages[C]!.items.map((m) => m.id)).toEqual([root.id]);
    apply({
      type: 'message.created',
      data: { message: msg({ threadRootId: root.id, alsoSendToChannel: true }) },
    });
    expect(ws().messages[C]!.items).toHaveLength(2);
    expect(inTimeline({ threadRootId: 'r', alsoSendToChannel: false })).toBe(false);
  });

  it('THR-01 열어 둔 스레드에는 답글이 붙고, 같은 이벤트를 두 번 받아도 한 번만', () => {
    const root = msg();
    useWorkspaces.getState().setThread(
      W,
      {
        root,
        replies: [],
        hasMoreBefore: false,
        hasMoreAfter: false,
        follow: { rootId: root.id, following: true, lastReadReplySeq: 0 },
      },
      'replace',
    );
    const reply = ev({
      type: 'message.created',
      data: { message: msg({ threadRootId: root.id }) },
    });
    useWorkspaces.getState().apply(reply);
    useWorkspaces.getState().apply(reply);
    expect(ws().threads[root.id]!.replies).toHaveLength(1);
  });

  it('THR-02 thread.updated로 루트 요약(답글 수·참여자·마지막 답글)을 채널 목록과 스레드 캐시 모두에서 고친다', () => {
    const root = msg();
    apply({ type: 'message.created', data: { message: root } });
    useWorkspaces.getState().setThread(
      W,
      {
        root,
        replies: [],
        hasMoreBefore: false,
        hasMoreAfter: false,
        follow: { rootId: root.id, following: false, lastReadReplySeq: 0 },
      },
      'replace',
    );
    apply({
      type: 'thread.updated',
      data: {
        rootId: root.id,
        channelId: C,
        replyCount: 3,
        replyParticipantIds: [BOB, ME],
        lastReplyAt: 'z',
        lastReplySeq: 9,
      },
    });
    expect(ws().messages[C]!.items[0]).toMatchObject({
      replyCount: 3,
      replyParticipantIds: [BOB, ME],
      lastReplySeq: 9,
    });
    expect(ws().threads[root.id]!.root).toMatchObject({ replyCount: 3 });
  });

  it('THR-04·THR-05 팔로우·스레드 읽음 이벤트는 캐시와 사이드바 수를 덮어쓴다', () => {
    const root = msg();
    useWorkspaces.getState().setThread(
      W,
      {
        root,
        replies: [],
        hasMoreBefore: false,
        hasMoreAfter: false,
        follow: { rootId: root.id, following: false, lastReadReplySeq: 0 },
      },
      'replace',
    );
    apply({
      type: 'thread_follow.updated',
      data: { rootId: root.id, following: true, lastReadReplySeq: 0 },
    });
    apply({
      type: 'thread_read.updated',
      data: { rootId: root.id, channelId: C, lastReadReplySeq: 5, unreadThreadCount: 0 },
    });
    expect(ws().threads[root.id]!.follow).toEqual({
      rootId: root.id,
      following: true,
      lastReadReplySeq: 5,
    });
    expect(ws().threadUnread).toBe(0);
  });
});

describe('MSG-07 리액션', () => {
  it('MSG-07 reaction.added/removed는 count를 덮어쓰고, 0이면 뺀다. reactedByMe는 내 이벤트일 때만 바뀐다', () => {
    const m = msg({ reactions: [] });
    apply({ type: 'message.created', data: { message: m } });
    const base = { messageId: m.id, channelId: C, threadRootId: null, emoji: 'thumbsup' };
    apply({ type: 'reaction.added', data: { ...base, userId: BOB, count: 1 } });
    apply({ type: 'reaction.added', data: { ...base, userId: ME, count: 2 } });
    expect(ws().messages[C]!.items[0]!.reactions).toEqual([
      { emoji: 'thumbsup', count: 2, userIds: [BOB, ME], reactedByMe: true },
    ]);
    apply({ type: 'reaction.removed', data: { ...base, userId: ME, count: 1 } });
    expect(ws().messages[C]!.items[0]!.reactions![0]).toMatchObject({
      count: 1,
      userIds: [BOB],
      reactedByMe: false,
    });
    apply({ type: 'reaction.removed', data: { ...base, userId: BOB, count: 0 } });
    expect(ws().messages[C]!.items[0]!.reactions).toEqual([]);
  });

  it('MSG-07 message.updated(이벤트)에는 reactions가 없으므로 기존 리액션을 지키고, 누른 사람은 10명까지만 기억한다', () => {
    const m = msg({ reactions: [{ emoji: 'tada', count: 1, userIds: [BOB] }] });
    apply({ type: 'message.created', data: { message: m } });
    const { reactions: _r, ...edited } = { ...m, contentText: '편집', editedAt: 'y' };
    apply({ type: 'message.updated', data: { message: edited as MessageDto } });
    expect(ws().messages[C]!.items[0]).toMatchObject({
      contentText: '편집',
      reactions: [{ emoji: 'tada' }],
    });
    let list = applyReaction([], { emoji: 'a', userId: 'u0', count: 1 }, true, ME);
    for (let i = 1; i < 15; i++)
      list = applyReaction(list, { emoji: 'a', userId: `u${i}`, count: i + 1 }, true, ME);
    expect(list[0]!.userIds).toHaveLength(10);
    expect(list[0]!.count).toBe(15);
  });

  it('MSG-07 낙관적 반영(reactLocal) 후 같은 이벤트가 와도 결과가 같다 (멱등)', () => {
    const m = msg({ reactions: [] });
    apply({ type: 'message.created', data: { message: m } });
    useWorkspaces.getState().reactLocal(W, m, 'eyes', true, 1);
    apply({
      type: 'reaction.added',
      data: {
        messageId: m.id,
        channelId: C,
        threadRootId: null,
        emoji: 'eyes',
        userId: ME,
        count: 1,
      },
    });
    expect(ws().messages[C]!.items[0]!.reactions).toEqual([
      { emoji: 'eyes', count: 1, userIds: [ME], reactedByMe: true },
    ]);
  });
});

describe('NOTI-02 · MSG-10 · WS-03', () => {
  it('NOTI-02 activity.created는 같은 id면 덮어쓰고(리액션 묶음), activity.read는 권위 있는 수로', () => {
    const a = { id: 'a1', kind: 'reaction', readAt: null, createdAt: 'x' } as never;
    apply({ type: 'activity.created', data: { activity: a, unreadCount: 4 } });
    apply({
      type: 'activity.created',
      data: { activity: { ...(a as object), actorCount: 3 } as never, unreadCount: 4 },
    });
    expect(Object.keys(ws().activity)).toEqual(['a1']);
    apply({ type: 'activity.read', data: { ids: null, unreadCount: 0 } });
    expect(ws().activity.a1!.readAt).not.toBeNull();
    expect(ws().activityUnread).toBe(0);
  });

  it('MSG-10 draft.updated로 다른 기기의 임시 저장을 반영하고, null이면 지운다', () => {
    const d = {
      channelId: C,
      threadRootId: 'r',
      contentJson: { type: 'doc', content: [{ type: 'paragraph' }] },
      updatedAt: 'x',
    };
    apply({ type: 'draft.updated', data: { channelId: C, threadRootId: 'r', draft: d as never } });
    expect(ws().drafts[draftKey(C, 'r')]).toBeDefined();
    apply({ type: 'draft.updated', data: { channelId: C, threadRootId: null, draft: null } });
    expect(ws().drafts[draftKey(C, null)]).toBeUndefined();
  });

  it('WS-03 member.joined로 새 멤버를 사용자 목록에 넣는다', () => {
    apply({ type: 'member.joined', data: { user: { id: 'u-new', name: '새 사람' } as never } });
    expect(ws().users['u-new']!.name).toBe('새 사람');
  });
});
