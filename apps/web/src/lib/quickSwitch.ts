import type { QuickSwitchItem, SidebarChannelDto, UserDto } from '@weave/shared';
import { bestScore } from './fuzzy';
import { LOCALE } from '../i18n';

// SRCH-03 빠른 전환기: 사이드바 데이터로 먼저(100ms 안) 매칭하고 서버 결과로 보강한다.
// 최근 방문은 이 기기(localStorage)에만 둔다 (backend 결정 6)

type Common = {
  id: string;
  /** 보여줄 이름 */
  label: string;
  /** 검색 대상 (사람: 이름·표시 이름·직함). 없으면 label */
  search?: string[];
  /** 서버가 찾아 준 결과: 로컬 매칭에 맞지 않아도 버리지 않는다(서버는 실명 등으로도 찾는다) */
  fromServer?: boolean;
};
export type SwitchEntry =
  | (Common & {
      kind: 'channel';
      channel: Pick<SidebarChannelDto, 'id' | 'type' | 'name' | 'hasUnread' | 'dmUserIds'> & {
        joined: boolean;
      };
    })
  | (Common & { kind: 'user'; user: UserDto; dmChannelId: string | null });

/** 사람 항목의 검색 대상 */
export const userSearch = (u: Pick<UserDto, 'name' | 'displayName' | 'title'>) =>
  [u.displayName, u.name, u.title].filter((x): x is string => !!x);

const RECENT = (uid: string, wid: string) => `weave:recent-visits:${uid}:${wid}`;
const MAX_RECENT = 10;

export function recentVisits(uid: string, wid: string): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT(uid, wid)) ?? '[]') as string[];
  } catch {
    return [];
  }
}
export function rememberVisit(uid: string, wid: string, cid: string) {
  try {
    const list = [cid, ...recentVisits(uid, wid).filter((x) => x !== cid)].slice(0, MAX_RECENT);
    localStorage.setItem(RECENT(uid, wid), JSON.stringify(list));
  } catch {
    // 저장소를 쓸 수 없음
  }
}

/**
 * 검색어가 없으면 최근 방문 순서. 있으면 일치 정도 > 최근 방문 > 안 읽음 > 이름.
 * 같은 대상(채널 id, 사람 id)은 한 번만 (서버 결과와 겹쳐도)
 */
export function rankSwitch(
  entries: SwitchEntry[],
  query: string,
  recent: string[],
  limit = 20,
): SwitchEntry[] {
  const q = query.trim().toLowerCase();
  // 같은 대상은 하나로: 로컬 항목을 쓰되, 서버가 찾아 준 것이면 그 표시를 넘겨받는다
  const byKey = new Map<string, SwitchEntry>();
  for (const e of entries) {
    const k = `${e.kind}:${e.id}`;
    const prev = byKey.get(k);
    if (!prev) byKey.set(k, e);
    else if (e.fromServer && !prev.fromServer) byKey.set(k, { ...prev, fromServer: true });
  }
  const uniq = [...byKey.values()];
  const rank = (e: SwitchEntry) => {
    const id = e.kind === 'channel' ? e.id : (e.dmChannelId ?? '');
    const r = recent.indexOf(id);
    return r < 0 ? Number.MAX_SAFE_INTEGER : r;
  };
  if (!q)
    return uniq
      .filter((e) => rank(e) !== Number.MAX_SAFE_INTEGER)
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, limit);
  return uniq
    .map((e) => {
      const s = bestScore(e.search ?? [e.label], q);
      // 서버 결과는 로컬로 맞지 않아도 남긴다(가장 낮은 점수)
      return { e, s: s || (e.fromServer ? 0.5 : 0) };
    })
    .filter((x) => x.s > 0)
    .sort(
      (a, b) =>
        b.s - a.s ||
        rank(a.e) - rank(b.e) ||
        Number(b.e.kind === 'channel' && b.e.channel.hasUnread) -
          Number(a.e.kind === 'channel' && a.e.channel.hasUnread) ||
        a.e.label.localeCompare(b.e.label, LOCALE),
    )
    .slice(0, limit)
    .map((x) => x.e);
}

/** 서버 보강 결과 → 항목 */
export function fromServer(
  items: QuickSwitchItem[],
  label: (i: QuickSwitchItem) => string,
): SwitchEntry[] {
  return items.map((i) =>
    i.kind === 'channel'
      ? {
          kind: 'channel',
          id: i.channel.id,
          label: label(i),
          channel: { ...i.channel, hasUnread: false, joined: i.joined },
          fromServer: true,
        }
      : {
          kind: 'user',
          id: i.user.id,
          label: label(i),
          search: userSearch(i.user),
          user: i.user,
          dmChannelId: i.dmChannelId,
          fromServer: true,
        },
  );
}
