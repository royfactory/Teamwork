import { describe, expect, it } from 'vitest';
import {
  relativeTime,
  statusExpiresAt,
  zoneDiffLabel,
  zonedLocalToIso,
  zoneOffsetMinutes,
} from './time';

const now = new Date('2026-12-08T03:00:00Z'); // 서울 화요일 12:00

describe('PRES-03 상태 만료 (사용자 시간대 기준)', () => {
  it('PRES-03 30분·1시간·4시간은 지금부터, 지우지 않음은 null', () => {
    expect(statusExpiresAt('30m', 'Asia/Seoul', now)).toBe('2026-12-08T03:30:00.000Z');
    expect(statusExpiresAt('4h', 'Asia/Seoul', now)).toBe('2026-12-08T07:00:00.000Z');
    expect(statusExpiresAt('never', 'Asia/Seoul', now)).toBeNull();
  });
  it('PRES-03 "오늘"은 그 시간대의 오늘 밤 자정 (서울과 뉴욕이 다르다)', () => {
    expect(statusExpiresAt('today', 'Asia/Seoul', now)).toBe('2026-12-08T15:00:00.000Z'); // 12/9 00:00 KST
    // 같은 순간 뉴욕은 12/7 22:00 → 12/8 00:00 EST = 05:00Z
    expect(statusExpiresAt('today', 'America/New_York', now)).toBe('2026-12-08T05:00:00.000Z');
  });
  it('PRES-03 "이번 주"는 다음 월요일 0시', () => {
    expect(statusExpiresAt('this_week', 'Asia/Seoul', now)).toBe('2026-12-13T15:00:00.000Z'); // 12/14(월) 00:00 KST
  });
  it('PRES-03 직접 고른 시각은 그 시간대의 벽시계 시각으로 읽는다', () => {
    expect(zonedLocalToIso('2026-12-08T18:30', 'Asia/Seoul')).toBe('2026-12-08T09:30:00.000Z');
  });
});

describe('PRES-04 현지 시간 차이 · UX-08 상대 시간', () => {
  it('PRES-04 상대가 나보다 늦으면 "늦음", 빠르면 "빠름", 같으면 같은 시간대', () => {
    expect(zoneOffsetMinutes('Asia/Seoul', now)).toBe(540);
    expect(zoneDiffLabel('Asia/Seoul', 'Asia/Ho_Chi_Minh', now)).toBe('내 시간보다 2시간 늦음');
    expect(zoneDiffLabel('Asia/Ho_Chi_Minh', 'Asia/Seoul', now)).toBe('내 시간보다 2시간 빠름');
    expect(zoneDiffLabel('Asia/Seoul', 'Asia/Tokyo', now)).toBe('나와 같은 시간대');
    expect(zoneDiffLabel('Asia/Seoul', 'Asia/Kolkata', now)).toBe('내 시간보다 3.5시간 늦음');
  });
  it('UX-08 방금 / N분 전 / N시간 전 / N일 전', () => {
    const base = now.getTime();
    expect(relativeTime(now.toISOString(), base + 10_000)).toBe('방금');
    expect(relativeTime(now.toISOString(), base + 5 * 60_000)).toBe('5분 전');
    expect(relativeTime(now.toISOString(), base + 3 * 3600_000)).toBe('3시간 전');
    expect(relativeTime(now.toISOString(), base + 50 * 3600_000)).toBe('2일 전');
  });
});
