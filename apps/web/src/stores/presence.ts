import { TIMINGS, type PresenceState } from '@weave/shared';
import { create } from 'zustand';

// PRES-01 프레즌스, PRES-02 입력 중. 기록하지 않는 ephemeral 신호라 메모리에만 둔다

export const typingKey = (
  wid: string,
  channelId: string,
  threadRootId: string | null | undefined,
) => `${wid}:${channelId}:${threadRootId ?? ''}`;

/** 입력 중 신호를 반영한다. 5초(typingExpireMs) 동안 새 신호가 없으면 지운다 */
export function applyTyping(
  state: Record<string, Record<string, number>>,
  key: string,
  userId: string,
  now: number,
): Record<string, Record<string, number>> {
  return { ...state, [key]: { ...(state[key] ?? {}), [userId]: now + TIMINGS.typingExpireMs } };
}

/** 지금 입력 중인 사용자 (먼저 시작한 순서) */
export function typingUsers(entry: Record<string, number> | undefined, now: number): string[] {
  return Object.entries(entry ?? {})
    .filter(([, until]) => until > now)
    .map(([u]) => u);
}

/** "A님이 입력 중…" / "A님과 B님이 입력 중…" / "A님 외 2명이 입력 중…" — 문구 키와 값만 돌려준다 */
export function typingPhrase(names: string[]): {
  key: 'typing.one' | 'typing.two' | 'typing.many';
  vars: Record<string, string | number>;
} | null {
  if (names.length === 0) return null;
  if (names.length === 1) return { key: 'typing.one', vars: { a: names[0]! } };
  if (names.length === 2) return { key: 'typing.two', vars: { a: names[0]!, b: names[1]! } };
  return { key: 'typing.many', vars: { a: names[0]!, count: names.length - 1 } };
}

interface PresenceStore {
  presence: Record<string, PresenceState>;
  /** typingKey → userId → 만료 시각(ms) */
  typing: Record<string, Record<string, number>>;
  setPresence(userId: string, p: PresenceState): void;
  addTyping(key: string, userId: string, now?: number): void;
  clearTyping(key: string, userId: string): void;
  prune(now?: number): void;
}

export const usePresence = create<PresenceStore>((set) => ({
  presence: {},
  typing: {},
  setPresence: (userId, p) =>
    set((s) => (s.presence[userId] === p ? s : { presence: { ...s.presence, [userId]: p } })),
  addTyping: (key, userId, now = Date.now()) =>
    set((s) => ({ typing: applyTyping(s.typing, key, userId, now) })),
  clearTyping: (key, userId) =>
    set((s) => {
      const entry = s.typing[key];
      if (!entry || !(userId in entry)) return s;
      const { [userId]: _gone, ...rest } = entry;
      return { typing: { ...s.typing, [key]: rest } };
    }),
  prune: (now = Date.now()) =>
    set((s) => {
      let changed = false;
      const typing: PresenceStore['typing'] = {};
      for (const [k, entry] of Object.entries(s.typing)) {
        const alive = Object.fromEntries(Object.entries(entry).filter(([, t]) => t > now));
        if (Object.keys(alive).length !== Object.keys(entry).length) changed = true;
        if (Object.keys(alive).length) typing[k] = alive;
      }
      return changed ? { typing } : s;
    }),
}));

// ── PRES-01 화면에 보이는 사용자만 구독 (presence.watch, 보낼 때마다 전체 교체) ──
const watchers = new Map<string, number>();
let onWatchChange: ((ids: string[]) => void) | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

export function setWatchListener(fn: ((ids: string[]) => void) | null) {
  onWatchChange = fn;
}
export const watchedUsers = () => [...watchers.keys()];
function changed() {
  clearTimeout(timer);
  // 스크롤로 행이 빠르게 들어오고 나가도 한 번만 보낸다
  timer = setTimeout(() => onWatchChange?.(watchedUsers()), 300);
}
/** 사용자 하나를 구독 목록에 올린다. 돌려준 함수로 내린다 (여러 곳에서 같은 사람을 봐도 셈한다) */
export function watchUser(userId: string): () => void {
  const n = watchers.get(userId) ?? 0;
  watchers.set(userId, n + 1);
  if (n === 0) changed();
  return () => {
    const c = (watchers.get(userId) ?? 1) - 1;
    if (c <= 0) {
      watchers.delete(userId);
      changed();
    } else watchers.set(userId, c);
  };
}
