// AUTH-02 / WS-02 마지막으로 보던 워크스페이스와, 워크스페이스별 마지막 대화방을 기억한다 (localStorage).
// 사용자별로 따로 저장한다(같은 브라우저에서 다른 계정으로 로그인해도 섞이지 않게).

interface Saved {
  wid?: string;
  channels: Record<string, string>;
}
type KV = Pick<Storage, 'getItem' | 'setItem'>;

const key = (userId: string) => `weave:last-location:${userId}`;
const storage = (): KV | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // 저장소를 막아 둔 브라우저
  }
};

export function readLocation(userId: string, kv: KV | null = storage()): Saved {
  try {
    const raw = kv?.getItem(key(userId));
    const v = raw ? (JSON.parse(raw) as Partial<Saved>) : {};
    return {
      ...(typeof v.wid === 'string' ? { wid: v.wid } : {}),
      channels: v.channels && typeof v.channels === 'object' ? v.channels : {},
    };
  } catch {
    return { channels: {} };
  }
}

export function rememberLocation(
  userId: string,
  wid: string,
  cid: string,
  kv: KV | null = storage(),
): void {
  const cur = readLocation(userId, kv);
  if (cur.wid === wid && cur.channels[wid] === cid) return;
  try {
    kv?.setItem(key(userId), JSON.stringify({ wid, channels: { ...cur.channels, [wid]: cid } }));
  } catch {
    // 저장 공간 부족 등: 기억하지 못해도 동작에는 문제없다
  }
}

/** `/`로 들어왔을 때 갈 워크스페이스: 마지막으로 보던 곳(아직 참여 중이면), 아니면 첫 번째 */
export function pickWorkspace(
  userId: string,
  wids: string[],
  kv: KV | null = storage(),
): string | undefined {
  const last = readLocation(userId, kv).wid;
  return last && wids.includes(last) ? last : wids[0];
}

/**
 * `/w/:wid`로 들어왔을 때 갈 대화방: 그 워크스페이스에서 마지막으로 보던 대화방.
 * 사이드바에 없으면(나갔거나, 보관됐거나, 권한이 없어졌으면) #general, 그것도 없으면 첫 대화방
 */
export function pickChannel(
  userId: string,
  wid: string,
  channels: Record<string, { id: string; isGeneral: boolean }>,
  kv: KV | null = storage(),
): string | undefined {
  const last = readLocation(userId, kv).channels[wid];
  if (last && channels[last]) return last;
  const list = Object.values(channels);
  return (list.find((c) => c.isGeneral) ?? list[0])?.id;
}
