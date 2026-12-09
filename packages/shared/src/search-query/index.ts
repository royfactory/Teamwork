// 검색 수식어 파서 (SRCH-02). 클라이언트(필터 UI와 양방향 동기화)와 서버(쿼리 생성)가 같이 쓰는 순수 함수다.
// 사람·채널 이름을 ID로 바꾸는 일은 하지 않는다 — 토큰만 뽑고, 해석은 서버가 권한을 검사하며 한다.

export const SEARCH_MODIFIERS = ['from', 'in', 'before', 'after', 'on', 'has', 'is'] as const;
export type SearchModifier = (typeof SEARCH_MODIFIERS)[number];
export const HAS_VALUES = ['file', 'link'] as const;
export type HasValue = (typeof HAS_VALUES)[number];
export const IS_VALUES = ['thread'] as const;
export type IsValue = (typeof IS_VALUES)[number];

export type SearchQueryIssueCode =
  /** before/after/on 값이 YYYY-MM-DD 형식의 실제 날짜가 아님 */
  | 'invalid_date'
  /** has:/is: 값이 모르는 값 (has:file|link, is:thread만) */
  | 'unknown_value'
  /** 수식어 뒤에 값이 없음 (`from:`) */
  | 'empty_value'
  /** 닫히지 않은 따옴표 (끝까지를 문구로 본다) */
  | 'unclosed_quote';

export interface SearchQueryIssue {
  /** 입력에 쓴 그대로의 토큰 */
  token: string;
  code: SearchQueryIssueCode;
}

export interface ParsedSearchQuery {
  /** 일반 단어. 모두 포함해야 한다(AND). 대소문자는 서버가 무시한다 */
  terms: string[];
  /** "정확한 문구". 따옴표 안 문자열 전체가 그대로 있어야 한다 */
  phrases: string[];
  /** from:@이름 → '이름' (@ 없이). 서버가 사람으로 해석 */
  from: string[];
  /** in:#채널 (또는 in:채널) → '채널' */
  inChannels: string[];
  /** in:@이름 → DM 상대 '이름' */
  inUsers: string[];
  /** YYYY-MM-DD. 날짜 경계는 검색하는 사람의 시간대 기준 (서버) */
  before: string | null;
  after: string | null;
  on: string | null;
  has: HasValue[];
  isThread: boolean;
  /** 무시한 토큰과 이유 (결과 화면에 안내로 보여준다) */
  issues: SearchQueryIssue[];
}

export const emptySearchQuery = (): ParsedSearchQuery => ({
  terms: [],
  phrases: [],
  from: [],
  inChannels: [],
  inUsers: [],
  before: null,
  after: null,
  on: null,
  has: [],
  isThread: false,
  issues: [],
});

/** 실제 달력 날짜인지 (2026-02-30, 2026-13-01 거절) */
export function isValidDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

interface RawToken {
  text: string;
  /** 토큰 전체가 따옴표로 묶인 문구였는가 */
  quoted: boolean;
  unclosed: boolean;
}

/** 공백으로 나누되 따옴표 안은 하나로 묶는다. `key:"값 공백"`도 하나의 토큰이다 */
function tokenize(input: string): RawToken[] {
  const out: RawToken[] = [];
  let i = 0;
  const s = input.replace(/[“”„‟]/g, '"'); // 스마트 따옴표 → "
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i]!)) i++;
    if (i >= s.length) break;
    let text = '';
    let quoted = false;
    let unclosed = false;
    if (s[i] === '"') {
      const end = s.indexOf('"', i + 1);
      quoted = true;
      if (end === -1) {
        text = s.slice(i + 1);
        unclosed = true;
        i = s.length;
      } else {
        text = s.slice(i + 1, end);
        i = end + 1;
      }
      out.push({ text, quoted, unclosed });
      continue;
    }
    while (i < s.length && !/\s/.test(s[i]!)) {
      if (s[i] === '"') {
        // key:"값" — 값 부분의 따옴표
        const end = s.indexOf('"', i + 1);
        if (end === -1) {
          text += s.slice(i + 1);
          unclosed = true;
          i = s.length;
        } else {
          text += s.slice(i + 1, end);
          i = end + 1;
        }
      } else text += s[i++];
    }
    out.push({ text, quoted, unclosed });
  }
  return out;
}

const pushUnique = <T>(arr: T[], v: T) => {
  if (!arr.includes(v)) arr.push(v);
};

/**
 * 검색어 → 구조. 수식어 이름은 대소문자를 가리지 않는다(`FROM:` = `from:`).
 * 모르는 `키:값`(예: URL `https://…`, `10:30`)은 일반 단어로 둔다. 잘못된 값은 issues에 담고 조건에서 뺀다.
 * 같은 날짜 수식어가 여러 번이면 마지막 것을 쓴다
 */
export function parseSearchQuery(input: string): ParsedSearchQuery {
  const q = emptySearchQuery();
  for (const tok of tokenize(input)) {
    if (tok.unclosed) q.issues.push({ token: tok.text, code: 'unclosed_quote' });
    if (tok.quoted) {
      const phrase = tok.text.trim();
      if (phrase) pushUnique(q.phrases, phrase);
      continue;
    }
    const m = /^([A-Za-z]+):(.*)$/s.exec(tok.text);
    const key = m?.[1]?.toLowerCase() as SearchModifier | undefined;
    if (!m || !key || !(SEARCH_MODIFIERS as readonly string[]).includes(key)) {
      pushUnique(q.terms, tok.text);
      continue;
    }
    const value = m[2]!.trim();
    if (!value || value === '@' || value === '#') {
      q.issues.push({ token: tok.text, code: 'empty_value' });
      continue;
    }
    switch (key) {
      case 'from':
        pushUnique(q.from, value.replace(/^@/, ''));
        break;
      case 'in':
        if (value.startsWith('@')) pushUnique(q.inUsers, value.slice(1));
        else pushUnique(q.inChannels, value.replace(/^#/, ''));
        break;
      case 'before':
      case 'after':
      case 'on':
        if (isValidDate(value)) q[key] = value;
        else q.issues.push({ token: tok.text, code: 'invalid_date' });
        break;
      case 'has': {
        const v = value.toLowerCase();
        if ((HAS_VALUES as readonly string[]).includes(v)) pushUnique(q.has, v as HasValue);
        else q.issues.push({ token: tok.text, code: 'unknown_value' });
        break;
      }
      case 'is':
        if (value.toLowerCase() === 'thread') q.isThread = true;
        else q.issues.push({ token: tok.text, code: 'unknown_value' });
        break;
    }
  }
  return q;
}

const quoteIfNeeded = (v: string) => {
  const clean = v.replace(/"/g, '');
  return /\s/.test(clean) ? `"${clean}"` : clean;
};

/**
 * 구조 → 검색어 (필터 UI에서 바꾼 조건을 입력창에 되돌릴 때). 순서는 고정:
 * 단어, "문구", from:, in:#, in:@, before:, after:, on:, has:, is:
 * parseSearchQuery(formatSearchQuery(q))는 issues를 빼고 q와 같다
 */
export function formatSearchQuery(q: Omit<ParsedSearchQuery, 'issues'>): string {
  return [
    ...q.terms.map((t) => t.replace(/"/g, '')).filter(Boolean),
    ...q.phrases.map((p) => `"${p.replace(/"/g, '')}"`),
    ...q.from.map((u) => `from:@${quoteIfNeeded(u)}`),
    ...q.inChannels.map((c) => `in:#${quoteIfNeeded(c)}`),
    ...q.inUsers.map((u) => `in:@${quoteIfNeeded(u)}`),
    ...(q.before ? [`before:${q.before}`] : []),
    ...(q.after ? [`after:${q.after}`] : []),
    ...(q.on ? [`on:${q.on}`] : []),
    ...q.has.map((h) => `has:${h}`),
    ...(q.isThread ? ['is:thread'] : []),
  ].join(' ');
}

/** 찾을 조건이 하나도 없는가 (빈 검색은 서버에 보내지 않는다) */
export function isEmptySearchQuery(q: ParsedSearchQuery): boolean {
  return (
    q.terms.length === 0 &&
    q.phrases.length === 0 &&
    q.from.length === 0 &&
    q.inChannels.length === 0 &&
    q.inUsers.length === 0 &&
    !q.before &&
    !q.after &&
    !q.on &&
    q.has.length === 0 &&
    !q.isThread
  );
}
