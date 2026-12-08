import type { SidebarChannelDto } from '@weave/shared';
import { describe, expect, it } from 'vitest';
import { sortEntries, visibleWhenCollapsed } from './Sidebar';

const e = (id: string, label: string, p: Partial<SidebarChannelDto> = {}) => ({
  label,
  c: {
    id,
    hasUnread: false,
    muted: false,
    mentionCount: 0,
    lastMessageAt: null,
    ...p,
  } as SidebarChannelDto,
});

describe('CH-08 사이드바 정렬·접기', () => {
  const list = [
    e('1', '나', { lastMessageAt: '2026-12-08T01:00:00Z' }),
    e('2', 'dev', { lastMessageAt: '2026-12-08T03:00:00Z' }),
    e('3', '가', { lastMessageAt: null }),
  ];
  it('CH-08 알파벳순(기본)과 최근 활동순', () => {
    // 한국어 정렬 규칙: 한글이 영문보다 앞
    expect(sortEntries(list, 'alpha').map((x) => x.label)).toEqual(['가', '나', 'dev']);
    expect(sortEntries(list, 'recent').map((x) => x.label)).toEqual(['dev', '나', '가']);
  });
  it('CH-08 접힌 섹션에도 현재 대화방, 안 읽음(음소거 아님), 멘션 있는 대화방은 남긴다', () => {
    expect(visibleWhenCollapsed(e('a', 'a'), 'a')).toBe(true);
    expect(visibleWhenCollapsed(e('a', 'a'), 'b')).toBe(false);
    expect(visibleWhenCollapsed(e('a', 'a', { hasUnread: true }), 'b')).toBe(true);
    expect(visibleWhenCollapsed(e('a', 'a', { hasUnread: true, muted: true }), 'b')).toBe(false);
    expect(visibleWhenCollapsed(e('a', 'a', { muted: true, mentionCount: 1 }), 'b')).toBe(true);
  });
});
