import { describe, expect, it } from 'vitest';
import { covers } from './useChannelMessages';

const l = (a: number, b: number, before: boolean, after: boolean) => ({
  items: Array.from({ length: b - a + 1 }, (_, i) => ({ seq: a + i })),
  hasMoreBefore: before,
  hasMoreAfter: after,
});

describe('MSG-09 캐시된 목록이 첫 안 읽은 메시지를 포함하는지', () => {
  it('중간 페이지(뒤가 더 있음)에 없는 seq는 포함하지 않는다 → 다시 불러온다', () => {
    expect(covers(l(16, 65, true, true), 121)).toBe(false);
    expect(covers(l(16, 65, true, true), 40)).toBe(true);
    expect(covers(l(16, 65, true, true), 3)).toBe(false);
  });
  it('끝까지 불러온 목록은 그 너머(새 메시지가 붙을 자리)도 포함으로 본다', () => {
    expect(covers(l(1, 30, false, false), 31)).toBe(true);
    expect(covers(l(10, 30, true, false), 31)).toBe(true);
  });
});
