import { TIMINGS } from '@weave/shared';
import { describe, expect, it } from 'vitest';
import { computePresence, type ConnPresence } from './presence.js';

const NOW = 1_800_000_000_000;
const conn = (o: Partial<ConnPresence> = {}): ConnPresence => ({
  clientType: 'web',
  state: 'active',
  focusWid: null,
  focusChannelId: null,
  lastActiveAt: NOW,
  seenAt: NOW,
  ...o,
});

describe('PRES-01 접속 상태 계산', () => {
  it('PRES-01 활동 중인 연결이 있으면 online, 없으면 offline', () => {
    expect(computePresence([conn()], false, NOW)).toBe('online');
    expect(computePresence([], false, NOW)).toBe('offline');
  });

  it('PRES-01 연결은 있지만 10분 동안 입력·포커스가 없으면 away', () => {
    const idle = conn({ lastActiveAt: NOW - TIMINGS.presenceAwayAfterMs - 1, state: 'hidden' });
    expect(computePresence([idle], false, NOW)).toBe('away');
    expect(computePresence([idle, conn({ lastActiveAt: NOW - 1000 })], false, NOW)).toBe('online');
  });

  it('PRES-01 수동 자리비움이 자동 판단보다 우선한다 (연결이 없으면 offline)', () => {
    expect(computePresence([conn()], true, NOW)).toBe('away');
    expect(computePresence([], true, NOW)).toBe('offline');
  });

  it('PRES-01 끊긴 지 30초 안이면 offline으로 바꾸지 않는다 (깜빡임 방지)', () => {
    const closed = (ago: number) => conn({ closedAt: NOW - ago });
    expect(computePresence([closed(TIMINGS.presenceOfflineGraceMs - 1000)], false, NOW)).toBe(
      'online',
    );
    expect(computePresence([closed(TIMINGS.presenceOfflineGraceMs + 1)], false, NOW)).toBe(
      'offline',
    );
  });

  it('PRES-01 heartbeat가 90초 넘게 끊긴 연결(죽은 게이트웨이)은 세지 않는다', () => {
    expect(computePresence([conn({ seenAt: NOW - 91_000 })], false, NOW)).toBe('offline');
  });
});
