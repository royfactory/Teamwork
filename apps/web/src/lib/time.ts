import type { StatusDuration } from '@weave/shared';
import { t } from '../i18n';

// UX-08 상대 시간, PRES-03 상태 만료 시각, PRES-04 현지 시간 차이

export function relativeTime(iso: string, now = Date.now()): string {
  const d = Math.max(0, now - new Date(iso).getTime());
  const m = Math.floor(d / 60_000);
  if (m < 1) return t('time.justNow');
  if (m < 60) return t('time.minutesAgo', { n: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t('time.hoursAgo', { n: h });
  return t('time.daysAgo', { n: Math.floor(h / 24) });
}

/** 그 시각에 그 시간대의 UTC 차이(분). 예: Asia/Seoul → 540 */
export function zoneOffsetMinutes(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (k: string) => Number(parts.find((p) => p.type === k)?.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** PRES-04 "내 시간보다 N시간 늦음/빠름" (상대가 나보다 늦으면 양수가 아니라 behind) */
export function zoneDiffLabel(mine: string, theirs: string, at = new Date()): string {
  const diffH = (zoneOffsetMinutes(theirs, at) - zoneOffsetMinutes(mine, at)) / 60;
  const n = Math.abs(diffH);
  const shown = Number.isInteger(n) ? String(n) : n.toFixed(1);
  if (diffH === 0) return t('profile.same');
  return diffH < 0 ? t('profile.behind', { n: shown }) : t('profile.ahead', { n: shown });
}

/** 그 시간대의 "그날 자정"을 UTC로 (dayOffset일 뒤의 0시) */
function zonedMidnight(timeZone: string, now: Date, dayOffset: number): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(now)
    .split('-')
    .map(Number);
  const guess = Date.UTC(ymd[0]!, ymd[1]! - 1, ymd[2]! + dayOffset, 0, 0, 0);
  // 그 날짜의 오프셋으로 보정한다 (서머타임 경계에서도 맞도록 두 번)
  let ts = guess - zoneOffsetMinutes(timeZone, new Date(guess)) * 60_000;
  ts = guess - zoneOffsetMinutes(timeZone, new Date(ts)) * 60_000;
  return new Date(ts);
}

/** 그 시간대에서 오늘이 무슨 요일인지 (0 = 일요일) */
function zonedWeekday(timeZone: string, now: Date): number {
  const w = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(now);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(w);
}

/**
 * PRES-03 만료 프리셋 → expiresAt (backend 결정 5: 사용자 시간대 기준으로 클라이언트가 계산).
 * today = 그 시간대의 오늘 밤 자정, this_week = 이번 주 일요일이 끝나는 자정(월요일 0시), never = null.
 * custom은 사용자가 고른 시각(ISO)
 */
export function statusExpiresAt(
  duration: StatusDuration | '30m' | '1h' | '4h',
  timeZone: string,
  now = new Date(),
  customIso?: string,
): string | null {
  switch (duration) {
    case 'never':
      return null;
    case '30m':
      return new Date(now.getTime() + 30 * 60_000).toISOString();
    case '1h':
      return new Date(now.getTime() + 60 * 60_000).toISOString();
    case '4h':
      return new Date(now.getTime() + 4 * 60 * 60_000).toISOString();
    case 'today':
      return zonedMidnight(timeZone, now, 1).toISOString();
    case 'this_week': {
      const wd = zonedWeekday(timeZone, now); // 일요일 0
      const daysToMonday = wd === 0 ? 1 : 8 - wd;
      return zonedMidnight(timeZone, now, daysToMonday).toISOString();
    }
    case 'custom':
      return customIso ? new Date(customIso).toISOString() : null;
  }
}

/** <input type="datetime-local"> 값(그 시간대의 벽시계 시각) → ISO */
export function zonedLocalToIso(local: string, timeZone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) return null;
  const guess = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!);
  const ts = guess - zoneOffsetMinutes(timeZone, new Date(guess)) * 60_000;
  return new Date(guess - zoneOffsetMinutes(timeZone, new Date(ts)) * 60_000).toISOString();
}
