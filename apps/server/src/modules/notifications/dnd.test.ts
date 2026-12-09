import { describe, expect, it } from 'vitest';
import { dndActiveUntil, scheduleActiveUntil, zonedToUtc } from './dnd.js';

const SEOUL = 'Asia/Seoul'; // UTC+9, 서머타임 없음
const at = (iso: string) => new Date(iso);

describe('NOTI-05 방해금지 계산 (내 시간대 기준)', () => {
  it('NOTI-05 평일 22:00~08:00 스케줄: 밤에는 다음 날 08:00까지, 낮에는 아님', () => {
    const s = {
      mon: ['22:00', '08:00'] as [string, string],
      tue: ['22:00', '08:00'] as [string, string],
    };
    // 2026-12-07(월) 23:00 KST = 14:00Z
    expect(scheduleActiveUntil(at('2026-12-07T14:00:00Z'), s, SEOUL)?.toISOString()).toBe(
      '2026-12-07T23:00:00.000Z',
    );
    // 화요일 07:30 KST (월요일 밤에 시작한 구간) → 화 08:00 KST
    expect(scheduleActiveUntil(at('2026-12-07T22:30:00Z'), s, SEOUL)?.toISOString()).toBe(
      '2026-12-07T23:00:00.000Z',
    );
    // 화요일 12:00 KST → 아님
    expect(scheduleActiveUntil(at('2026-12-08T03:00:00Z'), s, SEOUL)).toBeNull();
  });

  it('NOTI-05 같은 날 안의 구간(12:00~13:00), 끝 시각은 포함하지 않는다', () => {
    const s = { tue: ['12:00', '13:00'] as [string, string] };
    expect(scheduleActiveUntil(at('2026-12-08T03:30:00Z'), s, SEOUL)?.toISOString()).toBe(
      '2026-12-08T04:00:00.000Z',
    );
    expect(scheduleActiveUntil(at('2026-12-08T04:00:00Z'), s, SEOUL)).toBeNull();
  });

  it('NOTI-05 수동과 스케줄이 겹치면 늦은 쪽, 지난 수동 설정은 무시', () => {
    const s = { tue: ['12:00', '13:00'] as [string, string] };
    const now = at('2026-12-08T03:30:00Z');
    expect(dndActiveUntil(now, at('2026-12-08T06:00:00Z'), s, SEOUL)?.toISOString()).toBe(
      '2026-12-08T06:00:00.000Z',
    );
    expect(dndActiveUntil(now, at('2026-12-08T01:00:00Z'), null, SEOUL)).toBeNull();
    expect(dndActiveUntil(now, null, null, SEOUL)).toBeNull();
  });

  it('NOTI-05 시간대가 다르면 같은 순간도 다르게 계산된다 (호찌민 UTC+7)', () => {
    const s = { tue: ['10:00', '11:00'] as [string, string] };
    const now = at('2026-12-08T03:30:00Z'); // 서울 12:30, 호찌민 10:30
    expect(scheduleActiveUntil(now, s, SEOUL)).toBeNull();
    expect(scheduleActiveUntil(now, s, 'Asia/Ho_Chi_Minh')?.toISOString()).toBe(
      '2026-12-08T04:00:00.000Z',
    );
  });

  it('NOTI-05 서머타임 시간대에서도 벽시계 시각을 맞게 바꾼다 (뉴욕)', () => {
    expect(zonedToUtc(2026, 7, 1, 9, 0, 'America/New_York').toISOString()).toBe(
      '2026-07-01T13:00:00.000Z',
    );
    expect(zonedToUtc(2026, 12, 1, 9, 0, 'America/New_York').toISOString()).toBe(
      '2026-12-01T14:00:00.000Z',
    );
  });
});
