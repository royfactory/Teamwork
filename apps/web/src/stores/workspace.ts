import type {
  ActivityDto,
  WeaveEvent,
  BootstrapResponse,
  DraftDto,
  FileDto,
  InactiveUserDto,
  ListRepliesResponse,
  MessageDto,
  SidebarChannelDto,
  ThreadFollowDto,
  UserDto,
  WorkspaceRole,
} from '@weave/shared';
import { LIMITS } from '@weave/shared';
import { create } from 'zustand';
import {
  applyReaction,
  inTimeline,
  keepReactions,
  reactionEventDelta,
  type ThreadCache,
} from './messages';

export type { ThreadCache } from './messages';
export type { WeaveEvent };
/** 임시 저장 키: 대화방 입력창은 `cid:`, 스레드 입력창은 `cid:rootId` */
export const draftKey = (channelId: string, threadRootId: string | null | undefined) =>
  `${channelId}:${threadRootId ?? ''}`;

// 워크스페이스별 사이드바·사용자·메시지 상태. 실시간 이벤트는 applyEvent 하나로 반영한다.
// 모든 반영은 멱등이다: 같은 이벤트를 두 번 받아도 결과가 같다 (재연결 재전송, 04 §7.5).

export type SendStatus = 'pending' | 'failed';
export interface PendingMessage {
  clientMsgId: string;
  channelId: string;
  userId: string;
  contentJson: MessageDto['contentJson'];
  contentText: string;
  createdAt: string;
  status: SendStatus;
  /** THR-01 스레드 답글이면 루트 ID */
  threadRootId?: string | null;
  /** THR-03 채널에도 보내기 */
  alsoSendToChannel?: boolean;
  /** 서버가 거절한 이유 (화면 문구). 네트워크 오류면 없다 */
  error?: string;
  /** FILE-01 업로드가 끝난 첨부 (보내는 동안 카드로 보여준다) */
  files?: FileDto[];
}
export interface ChannelMessages {
  /** seq 오름차순, 서버에서 확정된 메시지 */
  items: MessageDto[];
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
}
/** ADM-02/WS-06 이 워크스페이스에서 빠진 사람 (화면 표시용 표식. 서버 DTO에는 없다) */
export type InactiveStatus = 'deactivated' | 'left';
/**
 * 스토어의 사용자: 서버 UserDto + 비활성 표식.
 * 비활성화됐거나 나간 사람도 남은 메시지의 이름을 그리려고 `users`에 둔다(bootstrap `inactiveUsers`).
 * 멘션 자동완성·DM·사람 선택·빠른 전환기는 `activeUsers()`만 쓴다
 */
export type WsUser =
  | (UserDto & { inactive?: undefined })
  /** 비활성 사용자는 최소 프로필만 온다(이메일·직함·시간대·상태 없음). 이벤트로 빠진 사람은 전체 프로필이 남아 있을 수 있다 */
  | (InactiveUserDto & Partial<UserDto> & { inactive: InactiveStatus });

export interface WorkspaceState {
  wid: string;
  me: BootstrapResponse['me'];
  workspace: BootstrapResponse['workspace'];
  channels: Record<string, SidebarChannelDto>;
  users: Record<string, WsUser>;
  /**
   * 내가 이 워크스페이스에서 빠졌다(ADM-02 비활성화, WS-06 나가기). 셸이 보고 다른 워크스페이스로 옮기고 안내한다.
   * 이 뒤로는 이 워크스페이스 이벤트가 오지 않는다(게이트웨이가 구독을 뺀다)
   */
  removed?: InactiveStatus;
  /** 마지막으로 반영한 이벤트 seq */
  cursor: number;
  messages: Record<string, ChannelMessages>;
  pending: Record<string, PendingMessage[]>;
  /** THR-01 열어 본 스레드 (rootId별). 이벤트로 바로 고친다 */
  threads: Record<string, ThreadCache>;
  /** THR-05 사이드바 "스레드" 숫자 */
  threadUnread: number;
  /** NOTI-02 사이드바 "Activity" 숫자 */
  activityUnread: number;
  /** NOTI-02 불러온 Activity 항목 (id별). 화면은 필터로 거르고 최신순으로 보여준다 */
  activity: Record<string, ActivityDto>;
  /** MSG-10 임시 저장 (draftKey별) */
  drafts: Record<string, DraftDto>;
  /** PRES-01 수동 자리비움 */
  manualAway: boolean;
  /** FILE-01 업로드 크기 한도 (bootstrap.limits, 없으면 기본 100MB) */
  maxFileSizeMb: number;
}

interface Store {
  byWs: Record<string, WorkspaceState>;
  load(b: BootstrapResponse): void;
  apply(e: WeaveEvent): void;
  setCursor(wid: string, seq: number): void;
  setMessages(
    wid: string,
    cid: string,
    page: { messages: MessageDto[]; hasMoreBefore: boolean; hasMoreAfter: boolean },
    mode: 'replace' | 'older' | 'newer',
  ): void;
  upsertMessage(wid: string, m: MessageDto): void;
  addPending(wid: string, p: PendingMessage): void;
  setPendingStatus(
    wid: string,
    cid: string,
    clientMsgId: string,
    status: SendStatus,
    error?: string,
  ): void;
  removePending(wid: string, cid: string, clientMsgId: string): void;
  /**
   * 읽음 위치 반영. 기본은 앞으로만 움직인다(로컬 낙관적 처리, /read 응답).
   * authoritative면 그 값으로 덮어쓴다(/unread·/read-all 응답: 뒤로 갈 수 있다, NOTI-01)
   */
  setReadState(
    wid: string,
    cid: string,
    lastReadSeq: number,
    mentionCount?: number,
    authoritative?: boolean,
  ): void;
  /** Shift+Esc 낙관적 처리: 모든 대화방을 끝까지 읽음, 멘션 0 (NOTI-01) */
  markAllReadLocal(wid: string): void;
  /** 음소거·알림 설정 (CH-08) */
  setPrefs(
    wid: string,
    cid: string,
    prefs: { muted?: boolean; notify?: SidebarChannelDto['notify'] },
  ): void;
  upsertChannel(wid: string, c: Partial<SidebarChannelDto> & Pick<SidebarChannelDto, 'id'>): void;
  removeChannel(wid: string, cid: string): void;
  clearMessages(wid: string): void;
  /** THR-01 스레드 답글 페이지 반영 (replace: 처음 / older: 위 / newer: 아래) */
  setThread(wid: string, page: ListRepliesResponse, mode: 'replace' | 'older' | 'newer'): void;
  setFollow(wid: string, f: ThreadFollowDto): void;
  setThreadUnread(wid: string, n: number): void;
  /** MSG-07 리액션 낙관적 반영과 응답 확정 (count가 권위 있는 값) */
  reactLocal(
    wid: string,
    m: Pick<MessageDto, 'id' | 'channelId' | 'threadRootId'>,
    emoji: string,
    added: boolean,
    count: number,
  ): void;
  /** NOTI-02 */
  mergeActivity(wid: string, items: ActivityDto[], unreadCount: number): void;
  markActivityRead(wid: string, ids: string[] | null, unreadCount: number): void;
  /** MSG-10 null이면 지운다 */
  setDraft(wid: string, key: string, draft: DraftDto | null): void;
  setManualAway(wid: string, away: boolean): void;
  /** WS-05·ADM-01 REST 응답(WorkspaceDetailDto)을 바로 반영한다. 같은 내용의 workspace.updated가 뒤따라도 결과가 같다 */
  setWorkspace(wid: string, info: Partial<BootstrapResponse['workspace']>): void;
  /** ADM-01 내 역할 (소유권 이전 응답 등) */
  setMyRole(wid: string, role: WorkspaceRole): void;
  /** ADM-02/WS-06 빠진 워크스페이스를 버린다 */
  drop(wid: string): void;
}

/** 메시지 하나를 채널 목록과 스레드 캐시(루트·답글) 모두에서 고친다. fn이 null을 돌려주면 뺀다 */
export function mapMessage(
  w: WorkspaceState,
  id: string,
  channelId: string,
  fn: (m: MessageDto) => MessageDto | null,
): WorkspaceState {
  let next = w;
  const list = w.messages[channelId];
  if (list && list.items.some((x) => x.id === id)) {
    const items: MessageDto[] = [];
    for (const x of list.items) {
      if (x.id !== id) items.push(x);
      else {
        const y = fn(x);
        if (y) items.push(y);
      }
    }
    next = { ...next, messages: { ...next.messages, [channelId]: { ...list, items } } };
  }
  for (const [rootId, t] of Object.entries(w.threads)) {
    const inRoot = t.root?.id === id;
    const inReplies = t.replies.some((x) => x.id === id);
    if (!inRoot && !inReplies) continue;
    const root =
      inRoot && t.root
        ? (fn(t.root) ?? { ...t.root, deletedAt: t.root.deletedAt ?? new Date().toISOString() })
        : t.root;
    const replies: MessageDto[] = [];
    for (const x of t.replies) {
      if (x.id !== id) replies.push(x);
      else {
        const y = fn(x);
        if (y) replies.push(y);
      }
    }
    next = { ...next, threads: { ...next.threads, [rootId]: { ...t, root, replies } } };
  }
  return next;
}

const removePendingOf = (w: WorkspaceState, m: MessageDto): WorkspaceState => {
  if (!m.clientMsgId || m.userId !== w.me.userId) return w;
  const pend = w.pending[m.channelId] ?? [];
  if (!pend.some((p) => p.clientMsgId === m.clientMsgId)) return w;
  return {
    ...w,
    pending: { ...w.pending, [m.channelId]: pend.filter((p) => p.clientMsgId !== m.clientMsgId) },
  };
};

/** 확정된 메시지(REST 응답·이벤트)를 채널 목록과 스레드 캐시에 넣는다 */
export function placeMessage(w: WorkspaceState, m: MessageDto): WorkspaceState {
  let next = removePendingOf(w, m);
  const list = next.messages[m.channelId];
  // 끝까지(최신) 불러온 대화방이면 붙인다. 아니면 다음에 불러올 때 받는다
  if (inTimeline(m) && list && !list.hasMoreAfter) {
    const prev = list.items.find((x) => x.id === m.id);
    next = {
      ...next,
      messages: {
        ...next.messages,
        [m.channelId]: { ...list, items: mergeMessages(list.items, [keepReactions(m, prev)]) },
      },
    };
  }
  if (m.threadRootId) {
    const t = next.threads[m.threadRootId];
    if (t && !t.hasMoreAfter) {
      const prev = t.replies.find((x) => x.id === m.id);
      next = {
        ...next,
        threads: {
          ...next.threads,
          [m.threadRootId]: { ...t, replies: mergeMessages(t.replies, [keepReactions(m, prev)]) },
        },
      };
    }
  }
  return next;
}

/** seq 기준 병합: 같은 id는 덮어쓰고 순서를 유지한다 */
export function mergeMessages(a: MessageDto[], b: MessageDto[]): MessageDto[] {
  const map = new Map<string, MessageDto>();
  for (const m of a) map.set(m.id, m);
  for (const m of b) map.set(m.id, m);
  return [...map.values()].sort((x, y) => x.seq - y.seq);
}

/** 멘션 자동완성·DM 대상·사람 선택·빠른 전환기용 활성 사용자 (ADM-02) */
export const activeUsers = (w: Pick<WorkspaceState, 'users'>): UserDto[] =>
  Object.values(w.users).filter((u) => !u.inactive);

function setRole(w: WorkspaceState, userId: string, role: WorkspaceRole): WorkspaceState {
  if (userId !== w.me.userId) return w;
  return { ...w, me: { ...w.me, role }, workspace: { ...w.workspace, role } };
}

function markInactive(w: WorkspaceState, userId: string, status: InactiveStatus): WorkspaceState {
  const u = w.users[userId];
  const users =
    u && u.inactive !== status ? { ...w.users, [userId]: { ...u, inactive: status } } : w.users;
  // 내가 빠졌으면 셸이 이 워크스페이스를 닫는다. 먼저 받은 이유(비활성화/나가기)를 유지한다
  const removed = userId === w.me.userId ? (w.removed ?? status) : w.removed;
  return users === w.users && removed === w.removed ? w : { ...w, users, removed };
}

const countsUnread = (m: MessageDto) => m.kind === 'user' && m.threadRootId === null;

function readActivity(w: WorkspaceState, ids: string[] | null): WorkspaceState {
  const now = new Date().toISOString();
  const activity = { ...w.activity };
  for (const a of Object.values(activity))
    if (!a.readAt && (ids === null || ids.includes(a.id))) activity[a.id] = { ...a, readAt: now };
  return { ...w, activity };
}

function withReadState(
  c: SidebarChannelDto,
  lastReadSeq: number,
  mentionCount: number,
): SidebarChannelDto {
  return { ...c, lastReadSeq, mentionCount, hasUnread: c.lastUnreadSeq > lastReadSeq };
}

function patchWs(
  s: Store,
  wid: string,
  fn: (w: WorkspaceState) => WorkspaceState | void,
): Partial<Store> {
  const w = s.byWs[wid];
  if (!w) return {};
  const next = fn(w);
  return next ? { byWs: { ...s.byWs, [wid]: next } } : {};
}

export function reduceEvent(w: WorkspaceState, e: WeaveEvent): WorkspaceState {
  const me = w.me.userId;
  switch (e.type) {
    case 'message.created': {
      const m = e.data.message;
      let next = placeMessage(w, m);
      const c = next.channels[m.channelId];
      if (c) {
        const mine = m.userId === me;
        const counts = countsUnread(m);
        const lastSeq = Math.max(c.lastSeq, m.seq);
        const lastUnreadSeq = counts ? Math.max(c.lastUnreadSeq, m.seq) : c.lastUnreadSeq;
        // 내가 보낸 루트 메시지면 거기까지 읽은 것으로 본다 (스레드 답글은 대화방 읽음 위치를 옮기지 않는다)
        const lastReadSeq = mine && inTimeline(m) ? Math.max(c.lastReadSeq, m.seq) : c.lastReadSeq;
        next = {
          ...next,
          channels: {
            ...next.channels,
            [c.id]: {
              ...c,
              lastSeq,
              lastUnreadSeq,
              lastReadSeq,
              hasUnread: lastUnreadSeq > lastReadSeq,
              lastMessageAt: counts ? m.createdAt : c.lastMessageAt,
            },
          },
        };
      }
      return next;
    }
    case 'message.updated':
    case 'message.deleted': {
      const m = e.data.message;
      const hard = e.type === 'message.deleted' && e.data.hard;
      return mapMessage(w, m.id, m.channelId, (x) => (hard ? null : keepReactions(m, x)));
    }
    case 'reaction.added':
    case 'reaction.removed': {
      const added = e.type === 'reaction.added';
      return mapMessage(w, e.data.messageId, e.data.channelId, (x) => ({
        ...x,
        reactions: applyReaction(x.reactions, reactionEventDelta(e), added, me),
      }));
    }
    case 'thread.updated': {
      const d = e.data;
      return mapMessage(w, d.rootId, d.channelId, (x) => ({
        ...x,
        replyCount: d.replyCount,
        replyParticipantIds: d.replyParticipantIds,
        lastReplyAt: d.lastReplyAt,
        lastReplySeq: d.lastReplySeq,
      }));
    }
    case 'thread_follow.updated': {
      const t = w.threads[e.data.rootId];
      return t ? { ...w, threads: { ...w.threads, [e.data.rootId]: { ...t, follow: e.data } } } : w;
    }
    case 'thread_read.updated': {
      const t = w.threads[e.data.rootId];
      const threads =
        t && t.follow
          ? {
              ...w.threads,
              [e.data.rootId]: {
                ...t,
                follow: { ...t.follow, lastReadReplySeq: e.data.lastReadReplySeq },
              },
            }
          : w.threads;
      return { ...w, threads, threadUnread: e.data.unreadThreadCount };
    }
    case 'activity.created':
      return {
        ...w,
        activity: { ...w.activity, [e.data.activity.id]: e.data.activity },
        activityUnread: e.data.unreadCount,
      };
    case 'activity.read':
      return { ...readActivity(w, e.data.ids), activityUnread: e.data.unreadCount };
    case 'draft.updated': {
      const key = draftKey(e.data.channelId, e.data.threadRootId);
      const { [key]: _gone, ...rest } = w.drafts;
      return { ...w, drafts: e.data.draft ? { ...rest, [key]: e.data.draft } : rest };
    }
    case 'member.joined':
      return { ...w, users: { ...w.users, [e.data.user.id]: e.data.user } };
    // ── ADM ──
    case 'member.deactivated':
      return markInactive(w, e.data.userId, 'deactivated');
    case 'member.left':
      return markInactive(w, e.data.userId, 'left');
    case 'member.reactivated':
      // 활성 목록으로 되돌린다 (inactive 표식 없는 새 객체). 역할도 함께 맞춘다
      return setRole(
        { ...w, users: { ...w.users, [e.data.user.id]: e.data.user } },
        e.data.user.id,
        e.data.role,
      );
    case 'member.role_changed':
      return setRole(w, e.data.userId, e.data.role);
    case 'workspace.updated': {
      const info = e.data.workspace;
      return {
        ...w,
        // role은 보는 사람마다 다르므로 페이로드에 없다 → 지금 값을 유지
        workspace: { ...w.workspace, ...info, role: w.workspace.role },
        maxFileSizeMb: info.settings.maxFileSizeMb,
      };
    }
    case 'channel.member_joined': {
      const ch = e.data.channel;
      const existing = w.channels[ch.id];
      if (existing) return { ...w, channels: { ...w.channels, [ch.id]: { ...existing, ...ch } } };
      if (!e.data.userIds.includes(me)) return w;
      const entry: SidebarChannelDto = {
        ...ch,
        lastUnreadSeq: 0,
        lastReadSeq: ch.lastSeq,
        hasUnread: false,
        mentionCount: 0,
        muted: false,
        notify: 'default',
      };
      return { ...w, channels: { ...w.channels, [ch.id]: entry } };
    }
    case 'channel.member_left': {
      const ch = e.data.channel;
      if (e.data.userIds.includes(me)) {
        const { [ch.id]: _gone, ...rest } = w.channels;
        return { ...w, channels: rest };
      }
      const existing = w.channels[ch.id];
      return existing ? { ...w, channels: { ...w.channels, [ch.id]: { ...existing, ...ch } } } : w;
    }
    case 'channel.updated':
    case 'channel.unarchived': {
      const existing = w.channels[e.data.channel.id];
      return existing
        ? { ...w, channels: { ...w.channels, [existing.id]: { ...existing, ...e.data.channel } } }
        : w;
    }
    case 'channel.archived': {
      // CH-05 보관된 채널은 사이드바에서 빠진다
      const { [e.data.channel.id]: _gone, ...rest } = w.channels;
      return { ...w, channels: rest };
    }
    case 'channel.created':
      return w; // 공개 채널 알림. 내가 멤버라면 member_joined로 들어온다
    case 'read_state.updated': {
      // 권위 있는 값: max가 아니라 덮어쓴다. "여기부터 안 읽음으로 표시"는 읽음 위치를 뒤로 옮긴다 (NOTI-01).
      // 이벤트는 seq 순서로 오고 apply()가 이미 받은 seq를 건너뛰므로 최신 값이 남는다(멱등)
      const c = w.channels[e.data.channelId];
      if (!c) return w;
      return {
        ...w,
        channels: {
          ...w.channels,
          [c.id]: withReadState(c, e.data.lastReadSeq, e.data.mentionCount),
        },
      };
    }
    case 'channel.prefs_updated': {
      const c = w.channels[e.data.channelId];
      if (!c) return w;
      return {
        ...w,
        channels: { ...w.channels, [c.id]: { ...c, muted: e.data.muted, notify: e.data.notify } },
      };
    }
    case 'user.updated': {
      // 비활성 사용자의 프로필이 바뀌어도 표식은 남긴다
      const prev = w.users[e.data.user.id];
      const user: WsUser = prev?.inactive
        ? { ...e.data.user, inactive: prev.inactive }
        : e.data.user;
      return { ...w, users: { ...w.users, [user.id]: user } };
    }
    case 'me.updated':
      // UX-07 본인 설정(화면 언어)은 워크스페이스 상태가 아니다. socket.ts가 세션(me.locale)에 반영한다
      return w;
  }
}

export const useWorkspaces = create<Store>((set) => ({
  byWs: {},
  load: (b) =>
    set((s) => {
      const prev = s.byWs[b.workspace.id];
      return {
        byWs: {
          ...s.byWs,
          [b.workspace.id]: {
            wid: b.workspace.id,
            me: b.me,
            workspace: b.workspace,
            channels: Object.fromEntries(b.channels.map((c) => [c.id, c])),
            users: Object.fromEntries([
              // 비활성 사용자를 먼저 넣는다: 같은 ID가 활성 목록에도 있으면(경합) 활성이 이긴다
              ...(b.inactiveUsers ?? []).map(
                (x) => [x.user.id, { ...x.user, inactive: x.status } satisfies WsUser] as const,
              ),
              ...b.users.map((u) => [u.id, u] as const),
            ]),
            cursor: b.eventSeq,
            messages: prev?.messages ?? {},
            pending: prev?.pending ?? {},
            threads: prev?.threads ?? {},
            threadUnread: b.threads?.unreadCount ?? 0,
            activityUnread: b.activity?.unreadCount ?? 0,
            activity: prev?.activity ?? {},
            drafts: Object.fromEntries(
              (b.drafts ?? []).map((d) => [draftKey(d.channelId, d.threadRootId), d]),
            ),
            manualAway: b.me.manualAway ?? false,
            maxFileSizeMb:
              b.workspace.settings?.maxFileSizeMb ??
              b.limits?.maxFileSizeMb ??
              LIMITS.fileMaxSizeMbDefault,
          },
        },
      };
    }),
  apply: (e) =>
    set((s) =>
      patchWs(s, e.wid, (w) => {
        if (e.seq <= w.cursor) return; // 이미 반영함
        return { ...reduceEvent(w, e), cursor: e.seq };
      }),
    ),
  setCursor: (wid, seq) =>
    set((s) => patchWs(s, wid, (w) => (seq > w.cursor ? { ...w, cursor: seq } : undefined))),
  setMessages: (wid, cid, page, mode) =>
    set((s) =>
      patchWs(s, wid, (w) => {
        const cur = w.messages[cid];
        const items =
          mode === 'replace' || !cur ? page.messages : mergeMessages(cur.items, page.messages);
        const hasMoreBefore = mode === 'newer' && cur ? cur.hasMoreBefore : page.hasMoreBefore;
        const hasMoreAfter = mode === 'older' && cur ? cur.hasMoreAfter : page.hasMoreAfter;
        return { ...w, messages: { ...w.messages, [cid]: { items, hasMoreBefore, hasMoreAfter } } };
      }),
    ),
  upsertMessage: (wid, m) =>
    set((s) =>
      patchWs(s, wid, (w) => {
        // 이미 있는 메시지(편집 등)는 그 자리에서 바꾸고, 새 메시지는 놓을 곳에 놓는다
        const placed = placeMessage(w, m);
        return mapMessage(placed, m.id, m.channelId, (x) => keepReactions(m, x));
      }),
    ),
  addPending: (wid, p) =>
    set((s) =>
      patchWs(s, wid, (w) => {
        const list = w.pending[p.channelId] ?? [];
        // 같은 clientMsgId는 한 번만 (새로고침 후 IndexedDB 대기열 복원과 겹칠 때, RT-05)
        if (list.some((x) => x.clientMsgId === p.clientMsgId)) return;
        // 이미 서버에서 확정된 메시지면 다시 넣지 않는다
        if (w.messages[p.channelId]?.items.some((m) => m.clientMsgId === p.clientMsgId)) return;
        return { ...w, pending: { ...w.pending, [p.channelId]: [...list, p] } };
      }),
    ),
  setPendingStatus: (wid, cid, clientMsgId, status, error) =>
    set((s) =>
      patchWs(s, wid, (w) => ({
        ...w,
        pending: {
          ...w.pending,
          [cid]: (w.pending[cid] ?? []).map((p) =>
            p.clientMsgId === clientMsgId ? { ...p, status, error } : p,
          ),
        },
      })),
    ),
  removePending: (wid, cid, clientMsgId) =>
    set((s) =>
      patchWs(s, wid, (w) => ({
        ...w,
        pending: {
          ...w.pending,
          [cid]: (w.pending[cid] ?? []).filter((p) => p.clientMsgId !== clientMsgId),
        },
      })),
    ),
  setReadState: (wid, cid, lastReadSeq, mentionCount, authoritative) =>
    set((s) =>
      patchWs(s, wid, (w) => {
        const c = w.channels[cid];
        if (!c) return;
        if (!authoritative && lastReadSeq <= c.lastReadSeq && mentionCount === undefined) return;
        const read = authoritative ? lastReadSeq : Math.max(c.lastReadSeq, lastReadSeq);
        return {
          ...w,
          channels: {
            ...w.channels,
            [cid]: withReadState(c, read, mentionCount ?? c.mentionCount),
          },
        };
      }),
    ),
  markAllReadLocal: (wid) =>
    set((s) =>
      patchWs(s, wid, (w) => ({
        ...w,
        channels: Object.fromEntries(
          Object.values(w.channels).map((c) => [
            c.id,
            withReadState(c, Math.max(c.lastReadSeq, c.lastSeq), 0),
          ]),
        ),
      })),
    ),
  setPrefs: (wid, cid, prefs) =>
    set((s) =>
      patchWs(s, wid, (w) => {
        const c = w.channels[cid];
        return c ? { ...w, channels: { ...w.channels, [cid]: { ...c, ...prefs } } } : undefined;
      }),
    ),
  upsertChannel: (wid, c) =>
    set((s) =>
      patchWs(s, wid, (w) => {
        const existing = w.channels[c.id];
        const entry = existing
          ? { ...existing, ...c }
          : ({
              lastUnreadSeq: 0,
              lastReadSeq: c.lastSeq ?? 0,
              hasUnread: false,
              mentionCount: 0,
              muted: false,
              notify: 'default',
              ...c,
            } as SidebarChannelDto);
        return { ...w, channels: { ...w.channels, [c.id]: entry } };
      }),
    ),
  removeChannel: (wid, cid) =>
    set((s) =>
      patchWs(s, wid, (w) => {
        const { [cid]: _gone, ...rest } = w.channels;
        return { ...w, channels: rest };
      }),
    ),
  clearMessages: (wid) => set((s) => patchWs(s, wid, (w) => ({ ...w, messages: {}, threads: {} }))),
  setThread: (wid, page, mode) =>
    set((s) =>
      patchWs(s, wid, (w) => {
        const rootId = page.root.id;
        const cur = w.threads[rootId];
        const replies =
          mode === 'replace' || !cur ? page.replies : mergeMessages(cur.replies, page.replies);
        return {
          ...w,
          threads: {
            ...w.threads,
            [rootId]: {
              root: page.root,
              replies,
              hasMoreBefore: mode === 'newer' && cur ? cur.hasMoreBefore : page.hasMoreBefore,
              hasMoreAfter: mode === 'older' && cur ? cur.hasMoreAfter : page.hasMoreAfter,
              follow: page.follow,
            },
          },
        };
      }),
    ),
  setFollow: (wid, f) =>
    set((s) =>
      patchWs(s, wid, (w) => {
        const t = w.threads[f.rootId];
        return t ? { ...w, threads: { ...w.threads, [f.rootId]: { ...t, follow: f } } } : undefined;
      }),
    ),
  setThreadUnread: (wid, n) => set((s) => patchWs(s, wid, (w) => ({ ...w, threadUnread: n }))),
  reactLocal: (wid, m, emoji, added, count) =>
    set((s) =>
      patchWs(s, wid, (w) =>
        mapMessage(w, m.id, m.channelId, (x) => ({
          ...x,
          reactions: applyReaction(
            x.reactions,
            { emoji, userId: w.me.userId, count },
            added,
            w.me.userId,
          ),
        })),
      ),
    ),
  mergeActivity: (wid, items, unreadCount) =>
    set((s) =>
      patchWs(s, wid, (w) => ({
        ...w,
        activity: { ...w.activity, ...Object.fromEntries(items.map((a) => [a.id, a])) },
        activityUnread: unreadCount,
      })),
    ),
  markActivityRead: (wid, ids, unreadCount) =>
    set((s) => patchWs(s, wid, (w) => ({ ...readActivity(w, ids), activityUnread: unreadCount }))),
  setDraft: (wid, key, draft) =>
    set((s) =>
      patchWs(s, wid, (w) => {
        const { [key]: _gone, ...rest } = w.drafts;
        return { ...w, drafts: draft ? { ...rest, [key]: draft } : rest };
      }),
    ),
  setManualAway: (wid, away) => set((s) => patchWs(s, wid, (w) => ({ ...w, manualAway: away }))),
  setWorkspace: (wid, info) =>
    set((s) =>
      patchWs(s, wid, (w) => ({
        ...w,
        workspace: { ...w.workspace, ...info, role: w.workspace.role },
        maxFileSizeMb: info.settings?.maxFileSizeMb ?? w.maxFileSizeMb,
      })),
    ),
  setMyRole: (wid, role) => set((s) => patchWs(s, wid, (w) => setRole(w, w.me.userId, role))),
  drop: (wid) =>
    set((s) => {
      if (!s.byWs[wid]) return {};
      const { [wid]: _gone, ...rest } = s.byWs;
      return { byWs: rest };
    }),
}));
