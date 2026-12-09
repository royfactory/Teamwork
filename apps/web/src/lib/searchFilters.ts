import { formatSearchQuery, parseSearchQuery, type ParsedSearchQuery } from '@weave/shared';

// SRCH-02 필터 UI ↔ 검색창 수식어 양방향 동기화. 상태는 늘 검색어 문자열 하나에서 시작한다

export type FilterPatch = Partial<Omit<ParsedSearchQuery, 'issues'>>;

/** 필터 UI에서 바꾼 조건을 검색어에 반영한다 (나머지 조건과 단어는 그대로) */
export function applyFilter(query: string, patch: FilterPatch): string {
  const { issues: _issues, ...cur } = parseSearchQuery(query);
  return formatSearchQuery({ ...cur, ...patch });
}

/** 검색어에서 필터 UI 상태를 읽는다 */
export const filtersOf = (query: string) => parseSearchQuery(query);

export interface ModifierContext {
  kind: 'from' | 'inChannel' | 'inUser';
  /** 지금까지 친 값 */
  prefix: string;
  /** 바꿀 범위 [start, end) */
  start: number;
  end: number;
}

/** 커서 앞 토큰이 `from:@…`, `in:#…`, `in:@…`이면 자동완성 문맥 */
export function modifierAt(input: string, cursor = input.length): ModifierContext | null {
  const before = input.slice(0, cursor);
  const m = /(?:^|\s)((from):@?|(in):([#@]))([^\s"]*)$/i.exec(before);
  if (!m) return null;
  const start = before.length - m[0].replace(/^\s/, '').length;
  const kind = m[2] ? 'from' : m[4] === '#' ? 'inChannel' : 'inUser';
  return { kind, prefix: m[5] ?? '', start, end: cursor };
}

/** 자동완성에서 고른 값으로 그 토큰을 바꾼다 (공백이 있으면 따옴표) */
export function completeModifier(input: string, ctx: ModifierContext, value: string): string {
  const v = /\s/.test(value) ? `"${value}"` : value;
  const token =
    ctx.kind === 'from' ? `from:@${v}` : ctx.kind === 'inChannel' ? `in:#${v}` : `in:@${v}`;
  const rest = input.slice(ctx.end);
  return `${input.slice(0, ctx.start)}${token}${rest.startsWith(' ') ? '' : ' '}${rest}`;
}
