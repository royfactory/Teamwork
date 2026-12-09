import type { SidebarChannelDto } from '@weave/shared';
import { t } from '../i18n';
import type { WsUser } from '../stores/workspace';

/** 화면에 쓸 이름. 비활성화된 사람은 "(비활성화됨)"을 붙인다 (ADM-02). 나간 사람(WS-06)은 붙이지 않는다 */
export const displayName = (u: WsUser | undefined) => {
  if (!u) return t('message.unknownUser');
  const name = plainName(u);
  return u.inactive === 'deactivated' ? t('member.inactiveName', { name }) : name;
};

/**
 * 표식 없는 이름. 시스템 메시지처럼 "님이 …"가 바로 붙는 문장에 쓴다
 * ("김지은 (비활성화됨)님이 채널을 보관했습니다"처럼 어색해지지 않게)
 */
export const plainName = (u: WsUser | undefined) =>
  u ? (u.displayName ?? u.name) : t('message.unknownUser');

/** 사이드바·헤더에 쓸 대화방 이름. DM은 상대 이름, 나에게 보내는 DM은 "내 이름 (나)" */
export function conversationName(
  c: Pick<SidebarChannelDto, 'type' | 'name' | 'dmUserIds'>,
  users: Record<string, WsUser>,
  me: string,
): string {
  if (c.type === 'public' || c.type === 'private') return c.name ?? '';
  const others = (c.dmUserIds ?? []).filter((id) => id !== me);
  if (others.length === 0) return `${displayName(users[me])} ${t('sidebar.you')}`;
  return others.map((id) => displayName(users[id])).join(', ');
}
