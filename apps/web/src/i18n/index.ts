import ko from './locales/ko.json';

// UI 문자열은 키로 관리한다 (UX-07). 기본 언어는 한국어
export type MessageKey = keyof typeof ko;
const messages: Record<MessageKey, string> = ko;

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const s = messages[key];
  return vars ? s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`)) : s;
}

/** 날짜·시간 표시 로케일 (UX-08). 영어 번역을 넣을 때 함께 바꾼다 */
export const LOCALE = 'ko-KR';

/**
 * 서버 오류 코드 → 사용자 문구. 모르는 코드면 일반 오류 문구 + 코드.
 * 서버 원문(message)은 보여주지 않는다(번역되지 않은 내부 문구가 그대로 드러나지 않게)
 */
export function errorText(err: unknown): string {
  const e = err as { code?: string };
  const key = `error.${e?.code}` as MessageKey;
  if (key in messages) return messages[key];
  return e?.code && e.code !== 'INTERNAL'
    ? t('common.errorWithCode', { code: e.code })
    : messages['common.error'];
}
