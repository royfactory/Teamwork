import type { UserLocale } from '@weave/shared';
import {
  browserLanguages,
  LANGUAGE,
  prefFromLocale,
  resolveLanguage,
  setLanguagePreference,
  type Language,
} from '../i18n';
import { setDesktopLanguage } from '../platform/desktopBridge';
import { useSession } from '../stores/session';

/**
 * UX-07 화면 언어 동기화. 기준은 서버 값 MeDto.locale(로그인·refresh·PATCH /me 응답, me.updated 이벤트)이다.
 * - 값이 있으면(ko·en) 그 언어, null이면 브라우저 언어를 따른다
 * - localStorage는 캐시: 다음에 앱을 열 때 서버 응답 전에도 같은 언어로 그린다(i18n/index.ts)
 * - 해석한 언어가 지금 화면 언어와 다르면 다시 불러온다. 같은 값을 여러 번 받아도(워크스페이스마다 me.updated) 한 번만
 */
export function applyServerLocale(
  locale: UserLocale | null,
  current: Language = LANGUAGE,
  reload: () => void = () => window.location.reload(),
): 'same' | 'reload' | 'unsaved' {
  const pref = prefFromLocale(locale);
  const saved = setLanguagePreference(pref);
  const target = resolveLanguage(pref, browserLanguages());
  if (target === current) return 'same';
  // 캐시에 쓰지 못했으면 다시 불러와도 같은 언어가 나온다 → 무한히 다시 불러오지 않게 그대로 둔다
  if (!saved) return 'unsaved';
  reload();
  return 'reload';
}

let started = false;
/** 앱 시작 때 한 번: 셸 메뉴 언어를 맞추고, 세션의 locale 변화를 따라간다 */
export function startLanguageSync(reload?: () => void): void {
  if (started) return;
  started = true;
  setDesktopLanguage(LANGUAGE);
  let last: UserLocale | null | undefined;
  const check = (me: { locale: UserLocale | null } | null) => {
    if (!me || me.locale === last) return;
    last = me.locale;
    applyServerLocale(me.locale, LANGUAGE, reload);
  };
  check(useSession.getState().me);
  useSession.subscribe((s) => check(s.me));
}
