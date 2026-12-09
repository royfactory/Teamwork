import { describe, expect, it } from 'vitest';
import { closeReasonBucket } from './gateway.js';

describe('OPS WS 종료 코드 메트릭 라벨', () => {
  it('OPS 종료 코드는 5가지로 묶는다 (임의 코드로 시계열이 늘지 않게)', () => {
    expect(
      [1000, 1001, 1012, 4001, 4008, 4999, 1006, 1011, 3000, 4000].map(closeReasonBucket),
    ).toEqual([
      'normal',
      'going_away',
      'restart',
      'app_4xxx',
      'app_4xxx',
      'app_4xxx',
      'other',
      'other',
      'other',
      'app_4xxx',
    ]);
  });
});
