import { describe, expect, it } from 'vitest';
import { sameDoc } from './composerFeatures';

describe('MSG-10 임시 저장 비교', () => {
  it('MSG-10 키 순서만 다른 같은 문서는 같다(다시 저장하지 않는다), 글자가 다르면 다르다', () => {
    const a = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '안녕' }] }],
    };
    const b = {
      content: [{ content: [{ text: '안녕', type: 'text' }], type: 'paragraph' }],
      type: 'doc',
    };
    expect(sameDoc(a, b)).toBe(true);
    expect(
      sameDoc(a, {
        ...b,
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '안녕!' }] }],
      }),
    ).toBe(false);
  });
});
