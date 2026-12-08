import { describe, expect, it } from 'vitest';
import { readTarget } from './readTarget';

describe('NOTI-01 화면에 보이는 마지막 메시지까지 읽음', () => {
  it('위치가 정해지기 전에는 읽음 처리하지 않는다', () => {
    expect(
      readTarget({ atBottom: null, hasMoreAfter: false, channelLastSeq: 50, visibleSeq: 20 }),
    ).toBe(0);
  });
  it('맨 아래가 아니면 보이는 메시지 중 가장 큰 seq까지만', () => {
    expect(
      readTarget({ atBottom: false, hasMoreAfter: false, channelLastSeq: 50, visibleSeq: 20 }),
    ).toBe(20);
  });
  it('맨 아래지만 뒤가 더 있으면(around 페이지) 보이는 데까지만', () => {
    expect(
      readTarget({ atBottom: true, hasMoreAfter: true, channelLastSeq: 50, visibleSeq: 30 }),
    ).toBe(30);
  });
  it('맨 아래이고 끝까지 불러왔으면 대화방 마지막 seq까지', () => {
    expect(
      readTarget({ atBottom: true, hasMoreAfter: false, channelLastSeq: 50, visibleSeq: 48 }),
    ).toBe(50);
  });
});
