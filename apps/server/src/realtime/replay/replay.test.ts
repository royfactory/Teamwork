import { describe, expect, it } from 'vitest';
import { admitEvent, MAX_REPLAY, replayStart, retentionLost, type WireEvent } from './replay.js';

const me = 'u-me';
const ev = (p: Partial<WireEvent>): WireEvent => ({
  wid: 'w',
  seq: 1,
  type: 'message.created',
  audience: { kind: 'workspace' },
  data: {},
  ...p,
});

describe('RT-03 재전송 규칙 (Gateway·GET /sync 공통)', () => {
  it('RT-03 따라잡을 이벤트가 1만 건을 넘으면 resync, 커서가 최신이면 할 일 없음', () => {
    expect(replayStart(10, 10)).toBe('up_to_date');
    expect(replayStart(0, MAX_REPLAY)).toBe('replay');
    expect(replayStart(0, MAX_REPLAY + 1)).toBe('resync');
  });

  it('RT-03 OPS 커서가 서버 seq보다 크면 ahead(복구·장애 조치), 같으면 최신', () => {
    expect(replayStart(11, 10)).toBe('ahead');
    expect(replayStart(10, 10)).toBe('up_to_date');
    expect(replayStart(1, 0)).toBe('ahead');
  });

  it('RT-03 커서 바로 다음 이벤트가 없으면 보관 기간 밖으로 본다', () => {
    expect(retentionLost(5, [])).toBe(true);
    expect(retentionLost(5, [ev({ seq: 7 })])).toBe(true);
    expect(retentionLost(5, [ev({ seq: 6 })])).toBe(false);
  });

  it('RT-03 ADM-03 채널 이벤트는 현재 멤버만, 나를 뺀 member_left는 보내고 그 뒤로는 막는다', () => {
    const channels = new Set(['c1']);
    const inC1 = ev({ audience: { kind: 'channel', channelId: 'c1' } });
    expect(admitEvent(me, channels, inC1)).toBe(true);
    expect(admitEvent(me, channels, ev({ audience: { kind: 'channel', channelId: 'c2' } }))).toBe(
      false,
    );
    expect(admitEvent(me, channels, ev({ audience: { kind: 'user', userId: 'other' } }))).toBe(
      false,
    );
    expect(admitEvent(me, channels, ev({ audience: { kind: 'user', userId: me } }))).toBe(true);
    const left = ev({
      type: 'channel.member_left',
      audience: { kind: 'channel', channelId: 'c1' },
      data: { channel: { id: 'c1' }, userIds: [me] },
    });
    expect(admitEvent(me, channels, left)).toBe(true);
    expect(admitEvent(me, channels, inC1)).toBe(false);
    const joined = ev({
      type: 'channel.member_joined',
      audience: { kind: 'channel', channelId: 'c1' },
      data: { channel: { id: 'c1' }, userIds: [me] },
    });
    expect(admitEvent(me, channels, joined)).toBe(true);
    expect(admitEvent(me, channels, inC1)).toBe(true);
  });
});
