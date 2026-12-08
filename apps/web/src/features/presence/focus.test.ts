import { describe, expect, it } from 'vitest';
import { focusState } from './useFocusReporter';

describe('PRES-01 활동 상태', () => {
  it('PRES-01 숨김 > 10분 입력 없음(idle) > active', () => {
    expect(focusState({ hidden: true, lastInputAt: 0, now: 0 })).toBe('hidden');
    expect(focusState({ hidden: false, lastInputAt: 0, now: 9 * 60_000 })).toBe('active');
    expect(focusState({ hidden: false, lastInputAt: 0, now: 10 * 60_000 })).toBe('idle');
  });
});
