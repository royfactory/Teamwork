import type { SuggestItem } from '@weave/editor';
import { avatarSrc } from './avatar';
import { LOCALE } from '../i18n';
import type { SidebarChannelDto, UserDto } from '@weave/shared';

// MSG-03 / MSG-04 자동완성 항목 계산 (06 §5.2 Autocomplete, 최대 8개)

const score = (text: string, q: string) => {
  const t = text.toLowerCase();
  if (!q) return 1;
  if (t.startsWith(q)) return 3;
  if (t.split(/[\s_-]/).some((w) => w.startsWith(q))) return 2;
  return t.includes(q) ? 1 : 0;
};

export interface UserSuggestOpts {
  users: UserDto[];
  /** 대화방 멤버 (먼저 보여준다). 모르면 null */
  memberIds: ReadonlySet<string> | null;
  me: string;
  /** DM이 아니면 @channel·@here도 제안한다 */
  broadcast: boolean;
  labels: { notMember: string; channel: string; here: string };
}

/** MSG-03 대화방 멤버가 먼저, 그다음 이름·표시 이름 일치 정도. 멤버가 아니면 "멤버 아님" 표시 */
export function suggestUsers(query: string, o: UserSuggestOpts): SuggestItem[] {
  const q = query.trim().toLowerCase();
  const ranked = o.users
    .map((u) => {
      const s = Math.max(score(u.displayName ?? '', q), score(u.name, q));
      const member = o.memberIds ? o.memberIds.has(u.id) : true;
      return { u, s, member };
    })
    .filter((x) => x.s > 0)
    .sort(
      (a, b) =>
        Number(b.member) - Number(a.member) ||
        b.s - a.s ||
        (a.u.displayName ?? a.u.name).localeCompare(b.u.displayName ?? b.u.name, LOCALE),
    );
  const items: SuggestItem[] = ranked.map(({ u, member }) => {
    const label = u.displayName ?? u.name;
    return {
      id: u.id,
      label,
      description: u.displayName ? u.name : u.title,
      hint: member ? null : o.labels.notMember,
      icon: { kind: 'user', userId: u.id, src: avatarSrc(u, 20) },
      insert: { type: 'mention', attrs: { kind: 'user', userId: u.id, label } },
    };
  });
  if (o.broadcast) {
    const special: SuggestItem[] = (['channel', 'here'] as const)
      .filter((k) => score(k, q) > 0)
      .map((k): SuggestItem => ({
        id: `@${k}`,
        label: `@${k}`,
        description: k === 'channel' ? o.labels.channel : o.labels.here,
        insert: {
          type: 'mention',
          attrs: k === 'channel' ? { kind: 'channel' } : { kind: 'here' },
        },
      }));
    return [...items.slice(0, 8 - special.length), ...special].slice(0, 8);
  }
  return items.slice(0, 8);
}

/** MSG-04 `#` 채널: 내가 볼 수 있는 채널(사이드바)에서 이름 일치 정도순 */
export function suggestChannels(query: string, channels: SidebarChannelDto[]): SuggestItem[] {
  const q = query.trim().toLowerCase();
  return channels
    .filter((c) => (c.type === 'public' || c.type === 'private') && c.name)
    .map((c) => ({ c, s: score(c.name!, q) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.c.name!.localeCompare(b.c.name!, LOCALE))
    .slice(0, 8)
    .map(({ c }) => ({
      id: c.id,
      label: c.name!,
      description: c.purpose,
      icon: { kind: c.type === 'private' ? 'private' : 'channel' },
      insert: { type: 'channelLink', attrs: { channelId: c.id, label: c.name! } },
    }));
}
