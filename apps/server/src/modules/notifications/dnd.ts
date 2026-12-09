import { WEEKDAYS, type DndSchedule, type Weekday } from '@weave/shared';

// NOTI-05 방해금지 계산 (사용자 시간대 기준). 순수 함수 — DB·시계는 밖에서 넣는다

interface LocalParts {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  weekday: Weekday;
}

function localParts(at: Date, tz: string): LocalParts {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
  });
  const parts = Object.fromEntries(f.formatToParts(at).map((p) => [p.type, p.value]));
  const wd = String(parts.weekday).toLowerCase().slice(0, 3) as Weekday;
  return {
    y: Number(parts.year),
    mo: Number(parts.month),
    d: Number(parts.day),
    h: Number(parts.hour),
    mi: Number(parts.minute),
    weekday: wd,
  };
}

/** 그 시간대의 벽시계 시각(y-m-d h:m) → UTC 시각. 서머타임 경계에서도 맞도록 오프셋을 두 번 맞춘다 */
export function zonedToUtc(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  tz: string,
): Date {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const p = localParts(new Date(t), tz);
    const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
    t += guess - asUtc;
  }
  return new Date(t);
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** 요일 하나 앞/뒤 */
const shiftDay = (wd: Weekday, by: number) => WEEKDAYS[(WEEKDAYS.indexOf(wd) + by + 7) % 7]!;

/**
 * 스케줄로 지금 방해금지 중이면 끝나는 시각, 아니면 null.
 * 오늘 시간대 [시작, 끝)과, 자정을 넘는 어제 시간대(끝 < 시작)를 본다
 */
export function scheduleActiveUntil(
  now: Date,
  schedule: DndSchedule | null,
  tz: string,
): Date | null {
  if (!schedule) return null;
  const p = localParts(now, tz);
  const nowMin = p.h * 60 + p.mi;
  const dayStart = (offsetDays: number) => {
    const base = new Date(Date.UTC(p.y, p.mo - 1, p.d + offsetDays));
    return { y: base.getUTCFullYear(), mo: base.getUTCMonth() + 1, d: base.getUTCDate() };
  };
  const at = (offsetDays: number, hhmm: string) => {
    const day = dayStart(offsetDays);
    return zonedToUtc(day.y, day.mo, day.d, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)), tz);
  };
  // 어제 시작해서 자정을 넘어온 구간
  const y = schedule[shiftDay(p.weekday, -1)];
  if (y && minutes(y[1]) < minutes(y[0]) && nowMin < minutes(y[1])) return at(0, y[1]);
  const t = schedule[p.weekday];
  if (t) {
    const [s, e] = [minutes(t[0]), minutes(t[1])];
    if (e > s && nowMin >= s && nowMin < e) return at(0, t[1]);
    if (e < s && nowMin >= s) return at(1, t[1]);
  }
  return null;
}

/** 지금 방해금지면 끝나는 시각(수동·스케줄 중 늦은 쪽), 아니면 null (UserDto.dndUntil, DndDto.activeUntil) */
export function dndActiveUntil(
  now: Date,
  manualUntil: Date | null,
  schedule: DndSchedule | null,
  tz: string,
): Date | null {
  const manual = manualUntil && manualUntil > now ? manualUntil : null;
  let sched: Date | null;
  try {
    sched = scheduleActiveUntil(now, schedule, tz);
  } catch {
    sched = null; // 잘못된 시간대
  }
  if (!manual) return sched;
  if (!sched) return manual;
  return manual > sched ? manual : sched;
}
