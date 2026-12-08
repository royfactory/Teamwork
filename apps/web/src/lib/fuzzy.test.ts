import type { UserDto } from '@weave/shared';
import { describe, expect, it } from 'vitest';
import { bestScore, fuzzyScore, initials, jamo } from './fuzzy';
import { rankSwitch, userSearch, type SwitchEntry } from './quickSwitch';

describe('SRCH-03 퍼지 매칭', () => {
  it('SRCH-03 점수: 접두어 > 단어 접두어 > 부분 문자열 > 초성 > 부분 순서', () => {
    expect(fuzzyScore('random', 'ran')).toBe(5);
    expect(fuzzyScore('qa-random', 'ran')).toBe(4);
    expect(fuzzyScore('xrandomx', 'ran')).toBe(3);
    expect(fuzzyScore('서연', 'ㅅㅇ')).toBe(2);
    expect(fuzzyScore('random', 'rndm')).toBe(1);
    expect(fuzzyScore('random', 'xyz')).toBe(0);
  });
  it('SRCH-03 한글: 초성 검색, 글자가 이어지지 않아도(품관 → 품질관리), 조합 중 자모도', () => {
    expect(initials('박서연')).toBe('ㅂㅅㅇ');
    expect(fuzzyScore('박서연', 'ㅅㅇ')).toBe(2);
    expect(fuzzyScore('품질관리 담당', '품관')).toBe(1);
    expect(jamo('서')).toBe('ㅅㅓ');
    expect(fuzzyScore('서연', '섲')).toBe(0); // 받침이 다르면 아니다
    expect(fuzzyScore('서연', '서ㅇ')).toBeGreaterThan(0); // 다음 글자 초성까지 친 상태
  });
  it('SRCH-03 사람은 이름·표시 이름·직함 중 가장 잘 맞는 것으로', () => {
    const u = { name: '최도윤', displayName: '도윤', title: '품질관리 담당' } as UserDto;
    expect(bestScore(userSearch(u), '최도윤')).toBe(5);
    expect(bestScore(userSearch(u), '품관')).toBe(1);
  });
});

describe('SRCH-03 정렬 · 서버 결과', () => {
  const ch = (id: string, label: string): SwitchEntry => ({
    kind: 'channel',
    id,
    label,
    channel: { id, type: 'public', name: label, hasUnread: false, dmUserIds: null, joined: true },
  });
  const user = (
    id: string,
    name: string,
    displayName: string | null,
    fromServer = false,
  ): SwitchEntry => {
    const u = { id, name, displayName, title: null } as UserDto;
    return {
      kind: 'user',
      id,
      label: displayName ?? name,
      search: userSearch(u),
      user: u,
      dmChannelId: null,
      fromServer,
    };
  };
  it('SRCH-03 "rndm" → random, 퍼지는 부분 문자열보다 뒤', () => {
    expect(rankSwitch([ch('a', 'random'), ch('b', 'dev')], 'rndm', []).map((e) => e.id)).toEqual([
      'a',
    ]);
    expect(
      rankSwitch([ch('a', 'ra-n-d-o-m'), ch('b', 'xrndmx')], 'rndm', []).map((e) => e.id),
    ).toEqual(['b', 'a']);
  });
  it('SRCH-03 실명으로 찾은 사람: 표시 이름이 달라도 남는다, 서버만 찾은 결과도 버리지 않는다', () => {
    const local = user('1', '최도윤', '도윤');
    expect(rankSwitch([local], '최도윤', []).map((e) => e.label)).toEqual(['도윤']);
    const serverOnly = user('2', 'Alice Kim', 'ak', true);
    expect(rankSwitch([serverOnly], '김앨리스', []).map((e) => e.id)).toEqual(['2']);
    // 같은 사람이 로컬·서버 둘 다 있으면 하나로
    expect(rankSwitch([local, { ...local, fromServer: true }], '최도윤', [])).toHaveLength(1);
  });
});
