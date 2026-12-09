import { LANGUAGE, LOCALE, t } from '../i18n';

// 시간 표시는 사용자 시간대·로케일을 따른다 (UX-08)

// Intl.DateTimeFormat은 만들 때 비싸다(행마다 여러 개). 같은 설정은 하나를 다시 쓴다 (MSG-09 스크롤 성능)
const formatters = new Map<string, Intl.DateTimeFormat>();
function fmt(locale: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(opts)}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, opts);
    formatters.set(key, f);
  }
  return f;
}

export function dayKey(iso: string, timeZone: string): string {
  return fmt('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(iso),
  );
}

/** "오늘" / "어제" / "12월 5일 (목)" / 올해가 아니면 "2025년 12월 5일 (금)" */
export function dayLabel(iso: string, timeZone: string, now = new Date()): string {
  const key = dayKey(iso, timeZone);
  const today = dayKey(now.toISOString(), timeZone);
  const yesterday = dayKey(new Date(now.getTime() - 86_400_000).toISOString(), timeZone);
  if (key === today) return t('time.today');
  if (key === yesterday) return t('time.yesterday');
  const sameYear = key.slice(0, 4) === today.slice(0, 4);
  const text = fmt(LOCALE, {
    timeZone,
    ...(sameYear ? {} : { year: 'numeric' }),
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  }).format(new Date(iso));
  // 한국어는 요일을 괄호로: "12월 5일 (목)". 다른 언어는 Intl 형식 그대로 ("Thu, December 5")
  return LANGUAGE === 'ko'
    ? text.replace(/\s*\((.)\)|\s(.)요일$/, ' ($1$2)').replace(/ (.)$/, ' ($1)')
    : text;
}

/** "오후 3:20" */
export function timeLabel(iso: string, timeZone: string): string {
  return fmt(LOCALE, { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}

/**
 * 목록(검색 결과·Activity·스레드)의 시각: 오늘이면 "오후 3:20", 아니면 "어제 오후 3:20" /
 * "12월 5일 (목) 오후 3:20" — 날짜 없이 시각만 보이면 언제인지 알 수 없다
 */
export function whenLabel(iso: string, timeZone: string, now = new Date()): string {
  const time = timeLabel(iso, timeZone);
  return dayKey(iso, timeZone) === dayKey(now.toISOString(), timeZone)
    ? time
    : `${dayLabel(iso, timeZone, now)} ${time}`;
}

/** 날짜만 ("2026. 12. 9."). 관리자 멤버 목록의 가입일 (ADM-01) */
export function dateLabel(iso: string, timeZone: string): string {
  return fmt(LOCALE, { timeZone, dateStyle: 'medium' }).format(new Date(iso));
}

/** 마우스를 올렸을 때 전체 날짜와 시간 */
export function fullLabel(iso: string, timeZone: string): string {
  return fmt(LOCALE, { timeZone, dateStyle: 'full', timeStyle: 'short' }).format(new Date(iso));
}

/**
 * IANA 옛 이름 → 지금 이름. Chromium의 Intl은 옛 이름(Asia/Saigon 등)을 주기도 한다.
 * 목록·기본값은 지금 이름으로 보여준다 (서버에 저장된 옛 이름은 그대로 고를 수 있게 남긴다)
 */
const TZ_ALIASES: Record<string, string> = {
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Ulan_Bator': 'Asia/Ulaanbaatar',
  'Asia/Dacca': 'Asia/Dhaka',
  'Asia/Thimbu': 'Asia/Thimphu',
  'Europe/Kiev': 'Europe/Kyiv',
  'America/Godthab': 'America/Nuuk',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Louisville': 'America/Kentucky/Louisville',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Pacific/Truk': 'Pacific/Chuuk',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Enderbury': 'Pacific/Kanton',
};
export const canonicalTimeZone = (zone: string): string => TZ_ALIASES[zone] ?? zone;

/** 브라우저 시간대 (AUTH-06 기본값). 알 수 없으면 undefined */
export function browserTimeZone(): string | undefined {
  try {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return z ? canonicalTimeZone(z) : undefined;
  } catch {
    return undefined;
  }
}

/** 설정 > 시간대 목록. 지원하지 않는 런타임이면 현재 값과 서울만 */
export function timeZones(current?: string): string[] {
  let list: string[];
  try {
    list =
      (Intl as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ??
      [];
  } catch {
    list = [];
  }
  const zones = [...list.map(canonicalTimeZone), current, browserTimeZone(), 'Asia/Seoul', 'UTC'];
  return [...new Set(zones.filter((z): z is string => !!z))].sort();
}

/** 기기 목록용 짧은 설명: "Chrome · Windows" (AUTH-05) */
export function describeUserAgent(ua: string | null): string | null {
  if (!ua) return null;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Electron\//.test(ua)
      ? 'Electron'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : null;
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua)
      ? 'macOS'
      : /Android/.test(ua)
        ? 'Android'
        : /iPhone|iPad/.test(ua)
          ? 'iOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : null;
  return [browser, os].filter(Boolean).join(' · ') || null;
}
