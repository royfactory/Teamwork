import type { ActivityDto } from '@weave/shared';
import { describe, expect, it } from 'vitest';
import { activityTitle, matchesFilter, visibleActivity } from './activity';

const a = (
  id: string,
  kind: ActivityDto['kind'],
  createdAt: string,
  p: Partial<ActivityDto> = {},
) =>
  ({
    id,
    kind,
    createdAt,
    actorId: 'u1',
    actorCount: 1,
    emoji: null,
    readAt: null,
    ...p,
  }) as ActivityDto;

describe('NOTI-02 Activity', () => {
  it('NOTI-02 필터: 멘션은 @사람과 @channel·@here 모두, 최신순', () => {
    const all = {
      x: a('x', 'mention', '2026-12-08T01:00:00Z'),
      y: a('y', 'channel_mention', '2026-12-08T03:00:00Z'),
      z: a('z', 'reaction', '2026-12-08T02:00:00Z'),
      w: a('w', 'thread_reply', '2026-12-08T04:00:00Z'),
    };
    expect(visibleActivity(all, 'mentions').map((x) => x.id)).toEqual(['y', 'x']);
    expect(visibleActivity(all, 'all').map((x) => x.id)).toEqual(['w', 'y', 'z', 'x']);
    expect(matchesFilter(all.w, 'threads')).toBe(true);
    expect(matchesFilter(all.z, 'threads')).toBe(false);
  });
  it('NOTI-02 리액션 묶음은 "외 N명"으로 요약', () => {
    expect(
      activityTitle(a('r', 'reaction', 'x', { actorCount: 3, emoji: 'tada' }), () => '김지은'),
    ).toBe('김지은님 외 2명이 :tada:(으)로 반응했습니다');
    expect(activityTitle(a('m', 'mention', 'x'), () => '김지은')).toBe(
      '김지은님이 회원님을 멘션했습니다',
    );
  });
});
