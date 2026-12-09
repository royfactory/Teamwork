import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HighlightedText, normalizeRanges, snippet } from './HighlightedText.js';

describe('SRCH-01 검색어 강조', () => {
  it('SRCH-01 맞은 구간만 <mark>로 감싸고 HTML로 해석하지 않는다', () => {
    const { container } = render(
      <HighlightedText text="<b>회의록</b> 공유" ranges={[{ start: 3, end: 6 }]} />,
    );
    expect(container.querySelectorAll('mark')).toHaveLength(1);
    expect(container.querySelector('mark')!.textContent).toBe('회의록');
    expect(container.querySelector('b')).toBeNull();
  });
  it('SRCH-01 겹치는 구간은 합치고 범위 밖은 자른다', () => {
    expect(
      normalizeRanges(
        [
          { start: 4, end: 8 },
          { start: 0, end: 2 },
          { start: 6, end: 20 },
        ],
        10,
      ),
    ).toEqual([
      { start: 0, end: 2 },
      { start: 4, end: 10 },
    ]);
  });
  it('SRCH-01 긴 본문은 첫 강조 구간 주변을 잘라 보여 준다', () => {
    const text = `${'가'.repeat(500)}목표${'나'.repeat(500)}`;
    const s = snippet(text, [{ start: 500, end: 502 }], 90);
    expect(s.text.startsWith('…')).toBe(true);
    expect(s.text.slice(s.ranges[0]!.start, s.ranges[0]!.end)).toBe('목표');
  });
});
