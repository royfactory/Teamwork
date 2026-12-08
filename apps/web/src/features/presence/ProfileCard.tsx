import type { ChannelDto, UserDto } from '@weave/shared';
import { Avatar, Button, Popover } from '@weave/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { t } from '../../i18n';
import { emojiChar } from '../../lib/emoji';
import { timeLabel } from '../../lib/format';
import { displayName } from '../../lib/names';
import { zoneDiffLabel } from '../../lib/time';
import { usePresence, watchUser } from '../../stores/presence';
import { useWorkspaces } from '../../stores/workspace';

/** PRES-01 이 사용자를 화면에 보이는 동안 presence.watch에 올린다 */
export function useWatchPresence(userId: string | null | undefined) {
  useEffect(() => (userId ? watchUser(userId) : undefined), [userId]);
  return usePresence((s) => (userId ? (s.presence[userId] ?? 'offline') : 'offline'));
}

export const presenceLabel = (p: 'online' | 'away' | 'offline') =>
  p === 'online' ? t('presence.online') : p === 'away' ? t('presence.away') : t('presence.offline');

/** PRES-04 프로필 카드: 아바타 · 이름 · 직함 · 상태 · 현지 시간(내 시간과의 차이) · [메시지 보내기] */
function Card({
  user,
  wid,
  myZone,
  me,
}: {
  user: UserDto;
  wid: string;
  myZone: string;
  me: string;
}) {
  const navigate = useNavigate();
  const presence = useWatchPresence(user.id);
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);
  const [failed, setFailed] = useState(false);
  const openDm = async () => {
    try {
      const c = await api<ChannelDto>('POST', `/workspaces/${wid}/conversations/dm`, {
        userIds: user.id === me ? [] : [user.id],
      });
      useWorkspaces
        .getState()
        .upsertChannel(wid, { ...c, lastReadSeq: c.lastSeq, lastUnreadSeq: c.lastSeq });
      navigate(`/w/${wid}/c/${c.id}`);
    } catch {
      setFailed(true);
    }
  };
  const now = new Date().toISOString();
  return (
    <div className="w-72 p-4">
      {/* 06 §5.2 ProfileCard 아바타 192. 상태는 아래 문구가 읽으므로 점은 장식 */}
      <Avatar
        userId={user.id}
        name={user.name}
        src={user.avatarUrl}
        size={192}
        presence={presence}
      />
      <p className="mt-3 text-lg font-bold text-fg">{displayName(user)}</p>
      {user.displayName && <p className="text-sm text-fg-muted">{user.name}</p>}
      {user.title && <p className="text-sm text-fg-muted">{user.title}</p>}
      <p className="mt-1 text-xs text-fg-subtle">{presenceLabel(presence)}</p>
      {(user.statusEmoji || user.statusText) && (
        <p className="mt-2 text-sm text-fg">
          {user.statusEmoji && (
            <span className="mr-1">{emojiChar(user.statusEmoji) ?? `:${user.statusEmoji}:`}</span>
          )}
          {user.statusText}
        </p>
      )}
      <p className="mt-2 text-sm text-fg-muted">
        {t('profile.localTime', { time: timeLabel(now, user.timezone) })}
        <span className="block text-xs text-fg-subtle">{zoneDiffLabel(myZone, user.timezone)}</span>
      </p>
      <Button className="mt-3 w-full" onClick={() => void openDm()}>
        {t('profile.message')}
      </Button>
      {failed && (
        <p role="alert" className="mt-2 text-xs text-fg-danger">
          {t('profile.openFailed')}
        </p>
      )}
    </div>
  );
}

/** 이름·아바타를 누르면 프로필 카드가 열린다 */
export function ProfileTrigger({
  user,
  wid,
  myZone,
  me,
  children,
  decorative,
}: {
  user: UserDto | undefined;
  wid: string;
  myZone: string;
  me: string;
  children: ReactNode;
  /** 같은 카드를 여는 다른 트리거가 있으면 Tab 정지·낭독에서 뺀다 (아바타) */
  decorative?: boolean;
}) {
  if (!user) return <>{children}</>;
  return (
    <Popover
      label={t('profile.title', { name: displayName(user) })}
      side="right"
      trigger={
        <button
          type="button"
          aria-label={decorative ? undefined : t('profile.title', { name: displayName(user) })}
          {...(decorative ? { tabIndex: -1, 'aria-hidden': true } : {})}
          className="rounded-md text-left hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
        >
          {children}
        </button>
      }
    >
      <Card user={user} wid={wid} myZone={myZone} me={me} />
    </Popover>
  );
}
