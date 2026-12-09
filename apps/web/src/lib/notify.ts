import type { NotificationPayload, UserDto } from '@weave/shared';
import { zonedLocalToIso } from './time';

// NOTI-04 OS 알림 표시 조건, NOTI-05 방해금지 끝 시각 (사용자 시간대 기준)

export function shouldShowNotification(o: {
  permission: NotificationPermission | 'unsupported';
  payload: Pick<NotificationPayload, 'channelId'>;
  /** 창에 포커스가 있고 지금 보는 대화방 */
  focusedChannelId: string | null;
  windowFocused: boolean;
}): boolean {
  if (o.permission !== 'granted') return false;
  // 서버도 포커스된 대화방에는 보내지 않지만, 포커스가 막 바뀐 경우를 한 번 더 거른다
  return !(o.windowFocused && o.focusedChannelId === o.payload.channelId);
}

/** 알림 내용. body가 null이면 받는 사람이 미리보기 숨기기를 켠 것 */
export function notificationContent(p: NotificationPayload, hiddenLabel: string) {
  return { title: p.title, body: p.body ?? hiddenLabel, tag: p.tag, silent: !p.sound };
}

/** 그 시간대의 벽시계 날짜 (YYYY-MM-DD) */
function zonedDate(timeZone: string, now: Date, dayOffset = 0): string {
  const d = new Date(now.getTime() + dayOffset * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export type DndChoice = '30m' | '1h' | '2h' | 'tomorrow' | 'custom';

/**
 * NOTI-05 수동 방해금지 끝 시각. "내일까지" = 사용자 시간대의 내일 오전 9시.
 * custom은 datetime-local 값(그 시간대의 벽시계 시각)
 */
export function dndUntil(
  choice: DndChoice,
  timeZone: string,
  now = new Date(),
  customLocal?: string,
): string | null {
  switch (choice) {
    case '30m':
      return new Date(now.getTime() + 30 * 60_000).toISOString();
    case '1h':
      return new Date(now.getTime() + 60 * 60_000).toISOString();
    case '2h':
      return new Date(now.getTime() + 2 * 60 * 60_000).toISOString();
    case 'tomorrow':
      return zonedLocalToIso(`${zonedDate(timeZone, now, 1)}T09:00`, timeZone);
    case 'custom':
      return customLocal ? zonedLocalToIso(customLocal, timeZone) : null;
  }
}

/** 이 사용자가 지금 방해금지 중인가 (zzz, DM 안내) */
export const inDnd = (u: Pick<UserDto, 'dndUntil'> | undefined, now = Date.now()) =>
  !!u?.dndUntil && Date.parse(u.dndUntil) > now;
