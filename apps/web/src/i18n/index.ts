import type { UserLocale } from '@weave/shared';
import en from './locales/en.json';
import ko from './locales/ko.json';

// UI 문자열은 키로 관리한다 (UX-07). 기본 언어는 한국어, 영어 번역(en.json)은 같은 키를 모두 갖는다(locales.test.ts)
// 수에 따라 바뀌는 문구는 `키_one`·`키_other`로 둔다(Intl.PluralRules 범주). 한국어는 `_other`만 있다. 부를 때는 접미사 없이 t('키', { count })
type RawKey = keyof typeof ko;
type StripPlural<K> = K extends `${infer Base}_other` ? Base : K;
export type MessageKey = StripPlural<RawKey>;
export type Language = 'ko' | 'en';
/** 설정 > 언어. auto = 브라우저(navigator.language)를 따른다. 저장된 값이 없으면 ko */
export type LanguagePreference = 'auto' | Language;

const DICTS: Record<Language, Record<string, string>> = { ko, en };
const LOCALES: Record<Language, string> = { ko: 'ko-KR', en: 'en-US' };
const STORAGE_KEY = 'weave.language';

/** 브라우저 언어 → 지원 언어. 영어면 en, 나머지는 ko */
export function languageFromBrowser(langs: readonly string[] | undefined): Language {
  for (const l of langs ?? []) {
    const base = l.toLowerCase().split('-')[0];
    if (base === 'ko' || base === 'en') return base;
  }
  return 'ko';
}

export function resolveLanguage(
  pref: LanguagePreference,
  langs: readonly string[] | undefined,
): Language {
  return pref === 'auto' ? languageFromBrowser(langs) : pref;
}

/** 서버 값(MeDto.locale) ↔ 설정 화면 값. null = 브라우저 따르기 */
export const prefFromLocale = (locale: UserLocale | null): LanguagePreference => locale ?? 'auto';
export const localeFromPref = (pref: LanguagePreference): UserLocale | null =>
  pref === 'auto' ? null : pref;

export function browserLanguages(): readonly string[] | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return navigator.languages?.length ? navigator.languages : [navigator.language];
}

export function getLanguagePreference(): LanguagePreference {
  try {
    const v = globalThis.localStorage?.getItem(STORAGE_KEY);
    return v === 'auto' || v === 'en' || v === 'ko' ? v : 'ko';
  } catch {
    return 'ko';
  }
}

/**
 * 지금 화면 언어. 앱을 불러올 때 한 번 정한다(바꾸면 다시 불러온다: 모듈 상수·캐시된 Intl 포맷이 모두 새 언어를 쓰게).
 * 기준은 서버 값(MeDto.locale, lib/languageSync.ts)이고, localStorage는 서버 응답 전 첫 화면이 깜빡이지 않게 하는 캐시다
 */
export const LANGUAGE: Language = resolveLanguage(getLanguagePreference(), browserLanguages());
/** 날짜·시간·숫자 표시 로케일 (UX-07·UX-08) */
export const LOCALE = LOCALES[LANGUAGE];
const messages = DICTS[LANGUAGE];

/** 브라우저 설정을 따랐을 때의 언어 (설정 화면 표시용) */
export const BROWSER_LANGUAGE: Language = languageFromBrowser(browserLanguages());

/** 언어 캐시 저장. 저장되었으면 true (다시 불러와도 같은 언어가 나온다) */
export function setLanguagePreference(pref: LanguagePreference): boolean {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, pref);
    return globalThis.localStorage?.getItem(STORAGE_KEY) === pref;
  } catch {
    // 저장할 수 없으면(사생활 보호 모드 등) 이번 세션만
    return false;
  }
}

if (typeof document !== 'undefined') {
  document.documentElement.lang = LANGUAGE;
  document.title = messages['app.name']!;
}

const numberFormat = new Intl.NumberFormat(LOCALE);
/** 숫자는 언어 형식으로 (1,234) */
export const formatNumber = (n: number): string => numberFormat.format(n);

const pluralRules = new Intl.PluralRules(LOCALE);
/** 복수형 문구 고르기: count(없으면 n)의 범주(one/other …), 그 범주가 없으면 _other. 키가 없으면 키 그대로 */
export function selectMessage(
  dict: Record<string, string>,
  rules: Intl.PluralRules,
  key: string,
  vars?: Record<string, string | number>,
): string {
  const direct = dict[key];
  if (direct !== undefined) return direct;
  const n =
    typeof vars?.count === 'number' ? vars.count : typeof vars?.n === 'number' ? vars.n : NaN;
  const form = Number.isNaN(n) ? 'other' : rules.select(n);
  return dict[`${key}_${form}`] ?? dict[`${key}_other`] ?? key;
}

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const s = selectMessage(messages, pluralRules, key, vars);
  return vars
    ? s.replace(/\{(\w+)\}/g, (_, k: string) => {
        const v = vars[k];
        if (v === undefined) return `{${k}}`;
        return typeof v === 'number' ? formatNumber(v) : v;
      })
    : s;
}

/**
 * 서버 오류 코드 → 사용자 문구. 모르는 코드면 일반 오류 문구 + 코드.
 * 서버 원문(message)은 보여주지 않는다(번역되지 않은 내부 문구가 그대로 드러나지 않게)
 */
export function errorText(err: unknown): string {
  const e = err as { code?: string; details?: { reason?: unknown } };
  // 이유가 있는 오류는 이유별 문구를 먼저 찾는다 (CH-06 CONVERSATION_READ_ONLY + details.reason)
  const reason = typeof e?.details?.reason === 'string' ? e.details.reason : null;
  const withReason = reason ? messages[`error.${e?.code}.${reason}`] : undefined;
  if (withReason) return withReason;
  const key = `error.${e?.code}`;
  if (key in messages) return messages[key]!;
  return e?.code && e.code !== 'INTERNAL'
    ? t('common.errorWithCode', { code: e.code })
    : messages['common.error']!;
}
