// SRCH-03 빠른 전환기 매칭 (03 SRCH-03). 점수: 접두어 > 단어 접두어 > 부분 문자열 > 초성 > 퍼지(부분 순서)
// 한글은 초성 검색("ㅅㅇ" → 서연)과 자모 단위 부분 순서("섲" 처럼 조합 중인 글자도)를 지원한다

const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
const JONG = [
  '',
  'ㄱ',
  'ㄲ',
  'ㄳ',
  'ㄴ',
  'ㄵ',
  'ㄶ',
  'ㄷ',
  'ㄹ',
  'ㄺ',
  'ㄻ',
  'ㄼ',
  'ㄽ',
  'ㄾ',
  'ㄿ',
  'ㅀ',
  'ㅁ',
  'ㅂ',
  'ㅄ',
  'ㅅ',
  'ㅆ',
  'ㅇ',
  'ㅈ',
  'ㅊ',
  'ㅋ',
  'ㅌ',
  'ㅍ',
  'ㅎ',
];
const SBASE = 0xac00;
const SEND = 0xd7a3;

const isSyllable = (c: string) => {
  const n = c.charCodeAt(0);
  return n >= SBASE && n <= SEND;
};

/** 한글 음절 → 초성 (그 밖의 글자는 그대로) */
export function initials(s: string): string {
  let out = '';
  for (const c of s) out += isSyllable(c) ? CHO[Math.floor((c.charCodeAt(0) - SBASE) / 588)]! : c;
  return out;
}

/** 한글 음절 → 자모 (자모 단위 부분 순서용) */
export function jamo(s: string): string {
  let out = '';
  for (const c of s) {
    if (!isSyllable(c)) {
      out += c;
      continue;
    }
    const i = c.charCodeAt(0) - SBASE;
    out += CHO[Math.floor(i / 588)]! + JUNG[Math.floor((i % 588) / 28)]! + JONG[i % 28]!;
  }
  return out;
}

const isSubsequence = (q: string, t: string) => {
  let i = 0;
  for (const c of t) if (c === q[i]) i += 1;
  return i === q.length;
};
const onlyChoseong = (q: string) => [...q].every((c) => CHO.includes(c));

/** 한 문자열에 대한 점수 (0 = 맞지 않음) */
export function fuzzyScore(text: string, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = text.toLowerCase();
  if (t.startsWith(q)) return 5;
  if (t.split(/[\s,_\-#/·]+/).some((w) => w.startsWith(q))) return 4;
  if (t.includes(q)) return 3;
  if (onlyChoseong(q)) {
    const ini = initials(t);
    if (ini.startsWith(q) || ini.includes(q)) return 2;
  }
  if (isSubsequence(q, t) || isSubsequence(jamo(q), jamo(t))) return 1;
  return 0;
}

/** 여러 검색 대상(이름·표시 이름·직함 등) 중 가장 높은 점수 */
export const bestScore = (fields: Array<string | null | undefined>, query: string) =>
  Math.max(0, ...fields.filter((f): f is string => !!f).map((f) => fuzzyScore(f, query)));
