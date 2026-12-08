import type { SidebarChannelDto, WeaveEvent } from '@weave/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { railSummary, reduceRailEvent, summarize, useRail } from './rail';

const ME = 'me';
const W = 'w1';
const ch = (p: Partial<SidebarChannelDto>) =>
  ({ hasUnread: false, muted: false, mentionCount: 0, ...p }) as SidebarChannelDto;
const msg = (p: Record<string, unknown> = {}) =>
  ({
    wid: W,
    seq: 5,
    type: 'message.created',
    data: { message: { kind: 'user', threadRootId: null, userId: 'other', ...p } },
  }) as unknown as WeaveEvent;

beforeEach(() => useRail.setState({ summaries: {}, cursors: {} }));

describe('WS-02 레일 안 읽음 요약', () => {
  it('WS-02 불러온 워크스페이스는 사이드바 상태에서 계산한다: 음소거한 대화방은 점에서 빼고 멘션은 더한다', () => {
    expect(
      summarize({
        channels: {
          a: ch({ id: 'a', hasUnread: true, muted: true, mentionCount: 2 }),
          b: ch({ id: 'b', mentionCount: 3 }),
        },
      }),
    ).toEqual({ hasUnread: false, mentionCount: 5 });
    expect(summarize({ channels: { a: ch({ id: 'a', hasUnread: true }) } })).toEqual({
      hasUnread: true,
      mentionCount: 0,
    });
  });

  it('WS-02 안 불러온 워크스페이스는 GET /workspaces 요약을 쓰고, 불러오면 스토어 값을 쓴다', () => {
    useRail.getState().setFromServer([
      {
        id: W,
        name: 'x',
        slug: 'x',
        iconUrl: null,
        role: 'member',
        hasUnread: true,
        mentionCount: 120,
      },
    ]);
    const { summaries } = useRail.getState();
    expect(railSummary(W, undefined, summaries)).toEqual({ hasUnread: true, mentionCount: 120 });
    expect(railSummary(W, { channels: {} }, summaries)).toEqual({
      hasUnread: false,
      mentionCount: 0,
    });
    expect(railSummary('unknown', undefined, summaries)).toEqual({
      hasUnread: false,
      mentionCount: 0,
    });
  });

  it('WS-02 다른 사람의 루트 메시지가 오면 안 읽음 점을 켠다. 내 메시지·스레드 답글·시스템 메시지는 아니다', () => {
    const none = { hasUnread: false, mentionCount: 0 };
    expect(reduceRailEvent(none, msg({ userId: ME }), ME).summary.hasUnread).toBe(false);
    expect(reduceRailEvent(none, msg({ threadRootId: 'r' }), ME).summary.hasUnread).toBe(false);
    expect(reduceRailEvent(none, msg({ kind: 'system' }), ME).summary.hasUnread).toBe(false);
    expect(reduceRailEvent(none, msg(), ME)).toEqual({
      summary: { hasUnread: true, mentionCount: 0 },
      stale: false,
    });
  });

  it('WS-02 이벤트만으로 계산할 수 없는 변화(다른 기기에서 읽음, 음소거 변경, 내보내짐)는 stale로 알린다', () => {
    const s = { hasUnread: true, mentionCount: 2 };
    const e = (type: string, data: unknown) => ({ wid: W, seq: 1, type, data }) as WeaveEvent;
    expect(reduceRailEvent(s, e('read_state.updated', {}), ME).stale).toBe(true);
    expect(reduceRailEvent(s, e('channel.prefs_updated', {}), ME).stale).toBe(true);
    expect(reduceRailEvent(s, e('channel.member_left', { userIds: [ME] }), ME).stale).toBe(true);
    expect(reduceRailEvent(s, e('channel.member_left', { userIds: ['x'] }), ME).stale).toBe(false);
    expect(reduceRailEvent(s, e('user.updated', {}), ME).stale).toBe(false);
  });

  it('RT-03 같은 이벤트를 두 번 받으면 두 번째는 무시하고 커서를 남긴다 (재연결 때 이어 받기)', () => {
    useRail.getState().setCursor(W, 4);
    expect(useRail.getState().applyUnloaded(msg(), ME)).toEqual({ stale: false });
    expect(useRail.getState().cursors[W]).toBe(5);
    expect(useRail.getState().summaries[W]?.hasUnread).toBe(true);
    expect(useRail.getState().applyUnloaded(msg(), ME)).toBeNull();
  });
});
