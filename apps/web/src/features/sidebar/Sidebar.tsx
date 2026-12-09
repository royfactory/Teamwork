import type { SidebarChannelDto } from '@weave/shared';
import { Avatar, IconButton, Menu, SidebarItem, SidebarSection } from '@weave/ui';
import {
  ArrowDownUp,
  AtSign,
  ChevronDown,
  Compass,
  Hash,
  Lock,
  MessageSquarePlus,
  MessagesSquare,
  Plus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { emojiChar } from '../../lib/emoji';
import { draftKey, useWorkspaces } from '../../stores/workspace';
import { useDisplayPresence } from '../presence/ProfileCard';
import { avatarSrc } from '../../lib/avatar';
import { useMemo } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { LOCALE, t } from '../../i18n';
import { conversationName } from '../../lib/names';
import { useSidebarPrefs, type SidebarSort } from '../../stores/sidebarPrefs';
import type { WorkspaceState } from '../../stores/workspace';
import { appPath } from '../../lib/basePath';
import { NotifyBanner } from '../notifications/NotifyBanner';
import { canInvite, canManageWorkspace } from '../../lib/workspacePermissions';

type Entry = { c: SidebarChannelDto; label: string };

/** CH-08 정렬: 알파벳순(기본) 또는 최근 활동순(마지막 메시지 시각, 같으면 이름) */
export function sortEntries(list: Entry[], sort: SidebarSort): Entry[] {
  const byName = (a: Entry, b: Entry) => a.label.localeCompare(b.label, LOCALE);
  return [...list].sort(
    sort === 'recent'
      ? (a, b) => (b.c.lastMessageAt ?? '').localeCompare(a.c.lastMessageAt ?? '') || byName(a, b)
      : byName,
  );
}

/** CH-08 섹션을 접어도 현재 대화방과 안 읽은(음소거 아님)·멘션 있는 대화방은 남긴다 */
export function visibleWhenCollapsed(e: Entry, activeId: string | undefined): boolean {
  return e.c.id === activeId || (e.c.hasUnread && !e.c.muted) || e.c.mentionCount > 0;
}

/** CH-08 사이드바: 채널 / 다이렉트 메시지 섹션(접기), 정렬, 안 읽음 굵게, 멘션 뱃지, 음소거 흐리게 */
export function Sidebar({
  ws,
  onCreateChannel,
  onBrowse,
  onNewDm,
  onInvite,
  onAdmin,
  onLeave,
  onClose,
}: {
  ws: WorkspaceState;
  onCreateChannel: () => void;
  onBrowse: () => void;
  onNewDm: () => void;
  onInvite: () => void;
  /** ADM-01·WS-05 관리 화면 (관리자·소유자에게만 보인다) */
  onAdmin: (tab: 'members' | 'settings') => void;
  /** WS-06 워크스페이스 나가기 (확인 대화상자) */
  onLeave: () => void;
  /** UX-04 좁은 화면 드로어로 열렸을 때만: 닫기 버튼 */
  onClose?: () => void;
}) {
  const { pathname } = useLocation();
  const hasDraft = (cid: string) => !!ws.drafts[draftKey(cid, null)];
  const navigate = useNavigate();
  const { cid } = useParams();
  const me = ws.me.userId;
  const { sort, collapsed, setSort, toggle } = useSidebarPrefs();
  const { channels, dms } = useMemo(() => {
    const all = Object.values(ws.channels).map((c) => ({
      c,
      label: conversationName(c, ws.users, me),
    }));
    return {
      channels: sortEntries(
        all.filter(({ c }) => c.type === 'public' || c.type === 'private'),
        sort,
      ),
      dms: sortEntries(
        all.filter(({ c }) => c.type === 'dm' || c.type === 'group_dm'),
        sort,
      ),
    };
  }, [ws.channels, ws.users, me, sort]);

  const go = (id: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    navigate(`/w/${ws.wid}/c/${id}`);
  };
  const shown = (list: Entry[], section: 'channels' | 'dms') =>
    collapsed[section] ? list.filter((e) => visibleWhenCollapsed(e, cid)) : list;

  return (
    <aside
      aria-label={t('shell.sidebar')}
      className="flex w-[260px] shrink-0 flex-col bg-sidebar text-fg-sidebar"
    >
      <header className="flex h-14 items-center justify-between gap-1 border-b border-line-sidebar px-4">
        <h1 className="min-w-0 flex-1 text-lg font-bold text-fg-on-brand">
          <Menu
            label={t('workspaceMenu.label', { name: ws.workspace.name })}
            align="start"
            trigger={
              <button
                type="button"
                className="flex max-w-full items-center gap-1 rounded-md px-1 py-0.5 text-left hover:bg-sidebar-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-fg-on-brand"
              >
                <span className="truncate">{ws.workspace.name}</span>
                <ChevronDown size={16} aria-hidden className="shrink-0" />
              </button>
            }
            items={[
              ...(canManageWorkspace(ws.me.role)
                ? [
                    {
                      key: 'settings',
                      label: t('workspaceMenu.settings'),
                      onSelect: () => onAdmin('settings'),
                    },
                    {
                      key: 'members',
                      label: t('workspaceMenu.members'),
                      onSelect: () => onAdmin('members'),
                    },
                    'separator' as const,
                  ]
                : []),
              {
                key: 'leave',
                label: t('workspaceMenu.leave'),
                tone: 'danger' as const,
                onSelect: onLeave,
              },
            ]}
          />
        </h1>
        <Menu
          label={t('sidebar.sort')}
          trigger={
            <IconButton label={t('sidebar.sort')} tone="sidebar" icon={<ArrowDownUp size={16} />} />
          }
          items={(['alpha', 'recent'] as const).map((s) => ({
            key: s,
            label: s === 'alpha' ? t('sidebar.sortAlpha') : t('sidebar.sortRecent'),
            checked: sort === s,
            onSelect: () => setSort(s),
          }))}
        />
        {canInvite(ws.me.role, ws.workspace.settings) && (
          <IconButton
            label={t('sidebar.invite')}
            tone="sidebar"
            icon={<UserPlus size={16} />}
            onClick={onInvite}
            aria-haspopup="dialog"
          />
        )}
        <IconButton
          label={t('sidebar.newDm')}
          tone="sidebar"
          icon={<MessageSquarePlus size={18} />}
          onClick={onNewDm}
        />
        {onClose && (
          <IconButton
            label={t('shell.closeNav')}
            tone="sidebar"
            icon={<X size={18} />}
            onClick={onClose}
          />
        )}
      </header>
      <div className="flex-1 overflow-y-auto px-2 py-3">
        <NotifyBanner />
        {/* THR-05 스레드, NOTI-02 Activity: 안 읽음이면 굵게 + 수 */}
        <ul className="mb-3">
          <li>
            <SidebarItem
              icon={<MessagesSquare size={14} />}
              label={t('sidebar.threads')}
              href={appPath(`/w/${ws.wid}/threads`)}
              active={pathname.endsWith('/threads')}
              unread={ws.threadUnread > 0}
              mentionCount={ws.threadUnread}
              mentionLabel={t('sidebar.unreadCount', { count: ws.threadUnread })}
              badgeVariant="count"
              onNavigate={(e) => {
                e.preventDefault();
                navigate(`/w/${ws.wid}/threads`);
              }}
            />
          </li>
          <li>
            <SidebarItem
              icon={<AtSign size={14} />}
              label={t('sidebar.activity')}
              href={appPath(`/w/${ws.wid}/activity`)}
              active={pathname.endsWith('/activity')}
              unread={ws.activityUnread > 0}
              mentionCount={ws.activityUnread}
              mentionLabel={t('sidebar.unreadCount', { count: ws.activityUnread })}
              badgeVariant="count"
              onNavigate={(e) => {
                e.preventDefault();
                navigate(`/w/${ws.wid}/activity`);
              }}
            />
          </li>
        </ul>
        <SidebarSection
          title={t('sidebar.channels')}
          collapsed={!!collapsed.channels}
          onToggle={() => toggle('channels')}
          actions={
            <>
              <IconButton
                label={t('sidebar.browseChannels')}
                tone="sidebar"
                icon={<Compass size={15} />}
                onClick={onBrowse}
              />
              <IconButton
                label={t('sidebar.addChannel')}
                tone="sidebar"
                icon={<Plus size={16} />}
                onClick={onCreateChannel}
              />
            </>
          }
        >
          <ul>
            {shown(channels, 'channels').map(({ c, label }) => (
              <li key={c.id}>
                <SidebarItem
                  icon={c.type === 'private' ? <Lock size={14} /> : <Hash size={14} />}
                  label={label}
                  href={appPath(`/w/${ws.wid}/c/${c.id}`)}
                  active={c.id === cid}
                  unread={c.hasUnread}
                  muted={c.muted}
                  mutedLabel={t('sidebar.muted')}
                  unreadLabel={t('sidebar.unreadSr')}
                  mentionCount={c.mentionCount}
                  mentionLabel={t('sidebar.mentions', { count: c.mentionCount })}
                  {...(hasDraft(c.id) ? { draftLabel: t('sidebar.draft') } : {})}
                  onNavigate={go(c.id)}
                />
              </li>
            ))}
          </ul>
        </SidebarSection>
        <SidebarSection
          className="mt-4"
          title={t('sidebar.dms')}
          collapsed={!!collapsed.dms}
          onToggle={() => toggle('dms')}
        >
          <ul>
            {shown(dms, 'dms').map(({ c, label }) => {
              const other = (c.dmUserIds ?? []).find((u) => u !== me) ?? me;
              return (
                <li key={c.id}>
                  <SidebarItem
                    icon={
                      c.type === 'group_dm' ? (
                        <Users size={14} />
                      ) : (
                        <DmAvatar wid={ws.wid} userId={other} name={label} />
                      )
                    }
                    statusEmoji={
                      c.type === 'dm' && ws.users[other]?.statusEmoji
                        ? (emojiChar(ws.users[other]!.statusEmoji!) ?? null)
                        : null
                    }
                    {...(hasDraft(c.id) ? { draftLabel: t('sidebar.draft') } : {})}
                    label={label}
                    href={appPath(`/w/${ws.wid}/c/${c.id}`)}
                    active={c.id === cid}
                    unread={c.hasUnread}
                    muted={c.muted}
                    mutedLabel={t('sidebar.muted')}
                    unreadLabel={t('sidebar.unreadSr')}
                    // DM은 안 읽은 메시지 수를 모르므로 숫자(빨간 멘션 뱃지) 대신 점으로 알린다 (06 §5.1 Badge dot)
                    unreadDot
                    mentionCount={c.mentionCount}
                    mentionLabel={t('sidebar.mentions', { count: c.mentionCount })}
                    onNavigate={go(c.id)}
                  />
                </li>
              );
            })}
          </ul>
        </SidebarSection>
      </div>
    </aside>
  );
}

/** CH-08 DM 상대의 프레즌스 점 (PRES-01: 보이는 동안 구독) */
function DmAvatar({ wid, userId, name }: { wid: string; userId: string; name: string }) {
  const presence = useDisplayPresence(wid, userId);
  const user = useWorkspaces((s) => s.byWs[wid]?.users[userId]);
  return (
    <Avatar
      userId={userId}
      name={name}
      src={avatarSrc(user, 20)}
      size={20}
      presence={presence}
      // 링크 이름이 상태에 따라 바뀌지 않게 점은 시각 정보로만 둔다 (상태는 프로필 카드에서 읽는다)
      presenceSurface="sidebar"
    />
  );
}
