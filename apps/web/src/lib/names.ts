import type { SidebarChannelDto, UserDto } from '@weave/shared';
import { t } from '../i18n';

export const displayName = (u: UserDto | undefined) =>
  u ? (u.displayName ?? u.name) : t('message.unknownUser');

/** 사이드바·헤더에 쓸 대화방 이름. DM은 상대 이름, 나에게 보내는 DM은 "내 이름 (나)" */
export function conversationName(
  c: Pick<SidebarChannelDto, 'type' | 'name' | 'dmUserIds'>,
  users: Record<string, UserDto>,
  me: string,
): string {
  if (c.type === 'public' || c.type === 'private') return c.name ?? '';
  const others = (c.dmUserIds ?? []).filter((id) => id !== me);
  if (others.length === 0) return `${displayName(users[me])} ${t('sidebar.you')}`;
  return others.map((id) => displayName(users[id])).join(', ');
}
