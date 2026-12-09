import type { WorkspaceDto } from '@weave/shared';
import { avatarSrc, workspaceIconSrc } from '../../lib/avatar';
import { Avatar, IconButton, Menu, WorkspaceRailItem } from '@weave/ui';
import { LogOut, Plus, Settings } from 'lucide-react';
import { useNavigate } from 'react-router';
import { t } from '../../i18n';
import { railSummary, useRail } from '../../stores/rail';
import { useSession } from '../../stores/session';
import { useWorkspaces } from '../../stores/workspace';
import { appPath } from '../../lib/basePath';
import { whenLabel } from '../../lib/format';
import { useInDnd } from '../presence/ProfileCard';

const MOD =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';

/** WS-02 워크스페이스 레일: 전환, 안 읽음 점·멘션 뱃지, 만들기, 설정, 로그아웃 */
export function Rail({
  workspaces,
  activeId,
  onCreate,
  onSettings,
  onLogout,
  onStatus,
  onToggleAway,
  onDnd,
  onResumeNotifications,
  onNotificationSettings,
}: {
  workspaces: WorkspaceDto[];
  activeId: string;
  onCreate: () => void;
  onSettings: () => void;
  onLogout: () => void;
  /** PRES-03 상태 설정 */
  onStatus: () => void;
  /** PRES-01 수동 자리비움 토글 */
  onToggleAway: () => void;
  /** NOTI-05 알림 일시 중지(방해금지) 대화상자 */
  onDnd: () => void;
  /** NOTI-05 방해금지 바로 해제 */
  onResumeNotifications: () => void;
  /** NOTI-03 알림 설정 */
  onNotificationSettings: () => void;
}) {
  const me = useSession((s) => s.me);
  const dnd = useInDnd(me);
  const away = useWorkspaces((s) => s.byWs[activeId]?.manualAway ?? false);
  const navigate = useNavigate();
  const byWs = useWorkspaces((s) => s.byWs);
  const summaries = useRail((s) => s.summaries);
  return (
    <nav
      aria-label={t('shell.rail')}
      className="flex w-[68px] shrink-0 flex-col items-center gap-3 bg-rail py-3"
    >
      <ul className="flex flex-col items-center gap-3">
        {workspaces.map((listed, i) => {
          // 불러온 워크스페이스는 workspace.updated로 고친 스토어 값(이름·아이콘)을 먼저 쓴다 (WS-05)
          const w = { ...listed, ...byWs[listed.id]?.workspace };
          const sum = railSummary(w.id, byWs[w.id], summaries);
          const parts = [
            w.name,
            ...(sum.hasUnread ? [t('shell.railUnread')] : []),
            ...(sum.mentionCount > 0 ? [t('shell.railMentions', { count: sum.mentionCount })] : []),
          ];
          return (
            <li key={w.id}>
              <WorkspaceRailItem
                name={w.name}
                href={appPath(`/w/${w.id}`)}
                label={parts.join(', ')}
                title={
                  i < 9
                    ? t('shell.railTitle', { name: w.name, shortcut: `${MOD}${i + 1}` })
                    : w.name
                }
                active={w.id === activeId}
                hasUnread={sum.hasUnread}
                mentionCount={sum.mentionCount}
                mentionLabel={t('shell.railMentions', { count: sum.mentionCount })}
                // 레일 칸 40px (06 §5.2)
                iconUrl={workspaceIconSrc(w, 40)}
                onNavigate={(e) => {
                  e.preventDefault();
                  navigate(`/w/${w.id}`);
                }}
              />
            </li>
          );
        })}
      </ul>
      <IconButton
        label={t('shell.addWorkspace')}
        tone="sidebar"
        size={32}
        icon={<Plus size={18} />}
        onClick={onCreate}
      />
      <div className="flex-1" />
      {me && (
        <Menu
          label={t('me.menu')}
          side="top"
          align="start"
          trigger={
            <button
              type="button"
              aria-label={t('me.menuWithState', {
                state: [
                  away ? t('presence.away') : t('presence.online'),
                  dnd ? t('presence.dnd') : null,
                ]
                  .filter(Boolean)
                  .join(', '),
                // UX-06 아바타 이니셜(보이는 글자)이 이름에 들어가게 (WCAG 2.5.3)
                name: me.name,
              })}
              title={t('me.menu')}
              className="rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg-on-brand"
            >
              <Avatar
                userId={me.id}
                name={me.name}
                src={avatarSrc(me, 32)}
                size={32}
                presence={dnd ? 'dnd' : away ? 'away' : 'online'}
                presenceSurface="rail"
              />
            </button>
          }
          items={[
            { key: 'status', label: t('status.set'), onSelect: onStatus },
            {
              key: 'away',
              label: away ? t('presence.setAuto') : t('presence.setAway'),
              onSelect: onToggleAway,
            },
            'separator',
            dnd && me.dndUntil
              ? {
                  key: 'dnd-off',
                  label: t('dnd.resumeUntil', { time: whenLabel(me.dndUntil, me.timezone) }),
                  onSelect: onResumeNotifications,
                }
              : { key: 'dnd', label: t('dnd.pauseMenu'), onSelect: onDnd },
            { key: 'notify', label: t('settings.notifications'), onSelect: onNotificationSettings },
          ]}
        />
      )}
      <IconButton
        label={t('shell.settings')}
        tone="sidebar"
        size={32}
        icon={<Settings size={17} />}
        onClick={onSettings}
        aria-haspopup="dialog"
      />
      <IconButton
        label={t('shell.logout')}
        tone="sidebar"
        size={32}
        icon={<LogOut size={16} />}
        onClick={onLogout}
      />
    </nav>
  );
}
