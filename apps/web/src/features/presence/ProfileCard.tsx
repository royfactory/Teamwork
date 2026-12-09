import type { ChannelDto, UserDto } from '@weave/shared';
import { avatarSrc } from '../../lib/avatar';
import { Avatar, Button, Popover } from '@weave/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { t } from '../../i18n';
import { emojiChar } from '../../lib/emoji';
import { timeLabel, whenLabel } from '../../lib/format';
import { displayName } from '../../lib/names';
import { zoneDiffLabel } from '../../lib/time';
import { usePresence, watchUser } from '../../stores/presence';
import { useWorkspaces, type WsUser } from '../../stores/workspace';

/** PRES-01 이 사용자를 화면에 보이는 동안 presence.watch에 올린다 */
export function useWatchPresence(userId: string | null | undefined) {
  useEffect(() => (userId ? watchUser(userId) : undefined), [userId]);
  return usePresence((s) => (userId ? (s.presence[userId] ?? 'offline') : 'offline'));
}

/** NOTI-05 이 사용자가 방해금지 중인가. 끝나는 순간 다시 그린다 */
export function useInDnd(u: Pick<UserDto, 'dndUntil'> | null | undefined): boolean {
  const until = u?.dndUntil ? Date.parse(u.dndUntil) : 0;
  const [, tick] = useState(0);
  const active = until > Date.now();
  useEffect(() => {
    if (!active) return;
    // setTimeout 최대값(약 24.8일)을 넘지 않게
    const id = setTimeout(
      () => tick((n) => n + 1),
      Math.min(until - Date.now() + 500, 2 ** 31 - 1),
    );
    return () => clearTimeout(id);
  }, [active, until]);
  return active;
}

/** 아바타 점: 오프라인이면 숨김이 먼저, 접속 중·자리 비움인데 방해금지면 달(모양으로 구분) */
export function useDisplayPresence(wid: string, userId: string | null | undefined) {
  const presence = useWatchPresence(userId);
  const user = useWorkspaces((s) => (userId ? s.byWs[wid]?.users[userId] : undefined));
  const dnd = useInDnd(user);
  return presence !== 'offline' && dnd ? ('dnd' as const) : presence;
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
  const dnd = useInDnd(user);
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
        src={avatarSrc(user, 192)}
        size={192}
        presence={dnd && presence !== 'offline' ? 'dnd' : presence}
      />
      <p className="mt-3 text-lg font-bold text-fg">{displayName(user)}</p>
      {user.displayName && <p className="text-sm text-fg-muted">{user.name}</p>}
      {user.title && <p className="text-sm text-fg-muted">{user.title}</p>}
      <p className="mt-1 text-xs text-fg-subtle">
        {/* "방해금지 중 · 오프라인"처럼 둘 다 읽는다 */}
        {dnd && user.dndUntil
          ? `${t('presence.dnd')} · ${presenceLabel(presence)}`
          : presenceLabel(presence)}
        {dnd && user.dndUntil && (
          <span className="block">
            {t('dnd.until', { time: whenLabel(user.dndUntil, myZone) })}
          </span>
        )}
      </p>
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
  label,
}: {
  user: WsUser | undefined;
  wid: string;
  myZone: string;
  me: string;
  children: ReactNode;
  /** 같은 카드를 여는 다른 트리거가 있으면 Tab 정지·낭독에서 뺀다 (아바타) */
  decorative?: boolean;
  /** 버튼 이름 (보이는 글자를 포함해야 한다, WCAG 2.5.3). 기본은 "프로필: 이름" */
  label?: string;
}) {
  // ADM-02 비활성화·나간 사람은 최소 프로필만 있다 → 카드(메시지 보내기 포함)를 열지 않는다
  if (!user || user.inactive) return <>{children}</>;
  return (
    <Popover
      label={t('profile.title', { name: displayName(user) })}
      side="right"
      trigger={
        <button
          type="button"
          aria-label={
            decorative ? undefined : (label ?? t('profile.title', { name: displayName(user) }))
          }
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
