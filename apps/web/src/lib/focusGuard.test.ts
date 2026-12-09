import { describe, expect, it } from 'vitest';
import { focusInOtherField } from './focusGuard';

describe('SRCH-05 MSG-01 작성기 자동 포커스 가드', () => {
  it('SRCH-05 검색창(combobox)·입력란·대화상자에 포커스가 있으면 작성기가 빼앗지 않는다, 링크·body면 가져간다', () => {
    document.body.innerHTML = `
      <input role="combobox" aria-label="검색" />
      <textarea></textarea>
      <a href="#">general</a>
      <button>x</button>
      <div role="dialog"><button id="in-dialog">저장</button></div>`;
    expect(focusInOtherField(document.querySelector('input'))).toBe(true);
    expect(focusInOtherField(document.querySelector('textarea'))).toBe(true);
    expect(focusInOtherField(document.querySelector('a'))).toBe(false);
    expect(focusInOtherField(document.querySelector('button'))).toBe(false);
    expect(focusInOtherField(document.querySelector('#in-dialog'))).toBe(true);
    expect(focusInOtherField(document.body)).toBe(false);
    expect(focusInOtherField(null)).toBe(false);
  });
});
