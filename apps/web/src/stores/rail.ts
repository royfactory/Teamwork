import type { WeaveEvent as WeaveEvent, WorkspaceListItemDto } from '@weave/shared';
import { create } from 'zustand';
import type { WorkspaceState } from './workspace';

// WS-02 레일 아이콘의 안 읽음 점·멘션 뱃지.
// - 불러온 워크스페이스: 스토어의 사이드바 상태에서 계산한다(summarize)
// - 아직 안 불러온 워크스페이스: GET /workspaces 요약에서 시작해, 같은 WebSocket으로 받는 이벤트로 갱신한다
//   (reduceRailEvent). 이벤트만으로 계산할 수 없는 변화(다른 기기에서 읽음 등)는 stale로 알려 요약을 다시 받는다.
// 서버 기준과 같게 센다: 안 읽음 = 음소거하지 않은 대화방 중 하나라도 안 읽음, 멘션 = 대화방 멘션 수의 합

export interface RailSummary {
  hasUnread: boolean;
  mentionCount: number;
}
export const NO_UNREAD: RailSummary = { hasUnread: false, mentionCount: 0 };

export function summarize(w: Pick<WorkspaceState, 'channels'>): RailSummary {
  let hasUnread = false;
  let mentionCount = 0;
  for (const c of Object.values(w.channels)) {
    if (c.hasUnread && !c.muted) hasUnread = true;
    mentionCount += c.mentionCount;
  }
  return { hasUnread, mentionCount };
}

/** 안 불러온 워크스페이스 요약에 이벤트 하나를 반영한다. stale이면 서버 요약을 다시 받아야 한다 */
export function reduceRailEvent(
  s: RailSummary,
  e: WeaveEvent,
  me: string | undefined,
): { summary: RailSummary; stale: boolean } {
  switch (e.type) {
    case 'message.created': {
      const m = e.data.message;
      // 스레드 답글은 대화방 안 읽음을 만들지 않는다 (M2: 답글 message.created도 멤버 전원에게 온다)
      const counts = m.kind === 'user' && m.threadRootId === null && m.userId !== me;
      // 음소거 여부는 이 워크스페이스를 불러오기 전에는 알 수 없다. 메시지마다 요약을 다시 받지 않도록
      // 일단 점을 켠다(음소거한 대화방이면 워크스페이스를 열거나 다음 요약에서 바로잡힌다)
      if (!counts || s.hasUnread) return { summary: s, stale: false };
      return { summary: { ...s, hasUnread: true }, stale: false };
    }
    case 'read_state.updated':
    case 'channel.prefs_updated':
    case 'channel.archived':
      return { summary: s, stale: true };
    case 'channel.member_left':
      return { summary: s, stale: !!me && e.data.userIds.includes(me) };
    // WS-05 이름·아이콘이 바뀜 → 레일 목록(GET /workspaces)을 다시 받는다
    case 'workspace.updated':
      return { summary: s, stale: true };
    // ADM-01/02, WS-06 내 역할이 바뀌었거나 내가 빠졌다 → 목록에서 빠지거나 역할이 바뀐다
    case 'member.role_changed':
    case 'member.deactivated':
    case 'member.left':
      return { summary: s, stale: !!me && e.data.userId === me };
    default:
      return { summary: s, stale: false };
  }
}

interface RailStore {
  /** 서버 요약 + 이벤트 반영 (안 불러온 워크스페이스용) */
  summaries: Record<string, RailSummary>;
  /** 안 불러온 워크스페이스의 이벤트 커서 (재연결 시 놓친 이벤트를 이어 받기 위해) */
  cursors: Record<string, number>;
  setFromServer(list: WorkspaceListItemDto[]): void;
  setCursor(wid: string, seq: number): void;
  dropCursor(wid: string): void;
  /** 반영했으면 stale 여부, 이미 받은 이벤트면 null */
  applyUnloaded(e: WeaveEvent, me: string | undefined): { stale: boolean } | null;
}

export const useRail = create<RailStore>((set, get) => ({
  summaries: {},
  cursors: {},
  setFromServer: (list) =>
    set({
      summaries: Object.fromEntries(
        list.map((w) => [w.id, { hasUnread: w.hasUnread, mentionCount: w.mentionCount }]),
      ),
    }),
  setCursor: (wid, seq) =>
    set((s) => ((s.cursors[wid] ?? -1) >= seq ? s : { cursors: { ...s.cursors, [wid]: seq } })),
  dropCursor: (wid) =>
    set((s) => {
      const { [wid]: _gone, ...rest } = s.cursors;
      return { cursors: rest };
    }),
  applyUnloaded: (e, me) => {
    const cur = get().cursors[e.wid];
    if (cur !== undefined && e.seq <= cur) return null; // 멱등
    const prev = get().summaries[e.wid] ?? NO_UNREAD;
    const { summary, stale } = reduceRailEvent(prev, e, me);
    set((s) => ({
      summaries: summary === prev ? s.summaries : { ...s.summaries, [e.wid]: summary },
      cursors: { ...s.cursors, [e.wid]: e.seq },
    }));
    return { stale };
  },
}));

/** 레일 한 칸의 요약: 불러왔으면 스토어에서 계산, 아니면 서버 요약 */
export function railSummary(
  wid: string,
  loaded: Pick<WorkspaceState, 'channels'> | undefined,
  summaries: Record<string, RailSummary>,
): RailSummary {
  return loaded ? summarize(loaded) : (summaries[wid] ?? NO_UNREAD);
}
