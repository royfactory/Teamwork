import { describe, expect, it, vi } from 'vitest';
import {
  applyTyping,
  typingPhrase,
  typingUsers,
  usePresence,
  watchUser,
  setWatchListener,
} from './presence';

describe('PRES-02 입력 중', () => {
  it('PRES-02 신호는 5초 뒤 만료되고, 새 신호가 오면 연장된다', () => {
    let s = applyTyping({}, 'k', 'a', 1_000);
    s = applyTyping(s, 'k', 'b', 3_000);
    expect(typingUsers(s.k, 5_500)).toEqual(['a', 'b']); // a는 1_000 + 5_000 = 6_000에 만료
    expect(typingUsers(s.k, 6_500)).toEqual(['b']);
    expect(typingUsers(s.k, 8_100)).toEqual([]);
    s = applyTyping(s, 'k', 'b', 8_000);
    expect(typingUsers(s.k, 12_000)).toEqual(['b']);
  });
  it('PRES-02 문구: 1명 / 2명 / "외 N명"', () => {
    expect(typingPhrase([])).toBeNull();
    expect(typingPhrase(['김지은'])).toEqual({ key: 'typing.one', vars: { a: '김지은' } });
    expect(typingPhrase(['김지은', '박서연'])!.key).toBe('typing.two');
    expect(typingPhrase(['a', 'b', 'c'])).toEqual({
      key: 'typing.many',
      vars: { a: 'a', count: 2 },
    });
  });
  it('스레드와 대화방 입력창은 따로 센다, 만료된 항목은 정리한다', () => {
    usePresence.setState({ typing: {} });
    usePresence.getState().addTyping('w:c:', 'a', 0);
    usePresence.getState().addTyping('w:c:r', 'b', 0);
    expect(Object.keys(usePresence.getState().typing)).toEqual(['w:c:', 'w:c:r']);
    usePresence.getState().prune(10_000);
    expect(usePresence.getState().typing).toEqual({});
  });
});

describe('PRES-01 presence.watch', () => {
  it('PRES-01 화면에 보이는 사용자만 구독하고, 여러 곳에서 봐도 하나로 센다 (300ms 묶음)', () => {
    vi.useFakeTimers();
    const sent: string[][] = [];
    setWatchListener((ids) => sent.push(ids));
    const a1 = watchUser('a');
    const a2 = watchUser('a');
    const b = watchUser('b');
    vi.advanceTimersByTime(300);
    expect(sent.at(-1)).toEqual(['a', 'b']);
    a1();
    vi.advanceTimersByTime(300);
    expect(sent).toHaveLength(1); // a는 아직 보인다
    a2();
    b();
    vi.advanceTimersByTime(300);
    expect(sent.at(-1)).toEqual([]);
    setWatchListener(null);
    vi.useRealTimers();
  });
});
