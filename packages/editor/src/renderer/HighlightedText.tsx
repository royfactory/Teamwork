import type { ReactNode } from 'react';

// SRCH-01 검색 결과 본문. contentText(평문)와 맞은 구간 [start, end)(UTF-16)을 React 노드로 그린다.
// HTML 문자열을 만들지 않는다 (MSG-02). 강조는 <mark>(bg.highlight) — 색만이 아니라 굵기도 함께 쓴다

export interface Range {
  start: number;
  end: number;
}

/** 겹치거나 범위를 벗어난 구간을 정리한다 */
export function normalizeRanges(ranges: Range[], length: number): Range[] {
  const sorted = ranges
    .map((r) => ({ start: Math.max(0, r.start), end: Math.min(length, r.end) }))
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start);
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

/** 긴 본문은 첫 강조 구간 앞뒤만 보여 준다 */
export function snippet(
  text: string,
  ranges: Range[],
  max = 240,
): { text: string; ranges: Range[] } {
  const rs = normalizeRanges(ranges, text.length);
  if (text.length <= max) return { text, ranges: rs };
  const first = rs[0]?.start ?? 0;
  let start = Math.max(0, first - Math.floor(max / 3));
  // 서로게이트 쌍 가운데를 자르지 않는다
  if (start > 0 && /[\uDC00-\uDFFF]/.test(text[start] ?? '')) start--;
  let end = Math.min(text.length, start + max);
  if (/[\uDC00-\uDFFF]/.test(text[end] ?? '')) end++;
  const pre = start > 0 ? '…' : '';
  const post = end < text.length ? '…' : '';
  const shift = start - pre.length;
  return {
    text: pre + text.slice(start, end) + post,
    ranges: normalizeRanges(
      rs.map((r) => ({ start: r.start - shift, end: r.end - shift })),
      pre.length + (end - start),
    ).filter((r) => r.start >= pre.length),
  };
}

export function HighlightedText({
  text,
  ranges,
  max,
}: {
  text: string;
  ranges: Range[];
  max?: number;
}) {
  const s = snippet(text, ranges, max);
  const parts: ReactNode[] = [];
  let at = 0;
  s.ranges.forEach((r, i) => {
    if (r.start > at) parts.push(s.text.slice(at, r.start));
    parts.push(
      <mark key={i} className="rounded-sm bg-highlight px-0.5 font-semibold text-fg">
        {s.text.slice(r.start, r.end)}
      </mark>,
    );
    at = r.end;
  });
  if (at < s.text.length) parts.push(s.text.slice(at));
  return <span className="whitespace-pre-wrap wrap-anywhere">{parts}</span>;
}
