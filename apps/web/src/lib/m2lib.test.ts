import type { SidebarChannelDto, UserDto } from '@weave/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { rankSwitch, recentVisits, rememberVisit, type SwitchEntry } from './quickSwitch';
import { suggestChannels, suggestUsers } from './suggest';

const u = (id: string, name: string, displayName: string | null = null) =>
  ({ id, name, displayName, title: null }) as UserDto;
const users = [u('1', '김지은'), u('2', '김민수'), u('3', '박서연', '서연'), u('4', '김하늘')];
const labels = { notMember: '멤버 아님', channel: '채널 전원', here: '접속 중인 사람' };

describe('MSG-03 사람 자동완성', () => {
  it('MSG-03 대화방 멤버가 먼저, 멤버가 아니면 "멤버 아님"', () => {
    const r = suggestUsers('김', {
      users,
      memberIds: new Set(['4']),
      me: '1',
      broadcast: false,
      labels,
    });
    expect(r.map((x) => x.label)).toEqual(['김하늘', '김민수', '김지은']);
    expect(r[0]!.hint).toBeNull();
    expect(r[1]!.hint).toBe('멤버 아님');
  });
  it('MSG-03 표시 이름으로도 찾고 멘션 노드에는 ID를 넣는다', () => {
    const r = suggestUsers('서연', { users, memberIds: null, me: '1', broadcast: false, labels });
    expect(r[0]!.insert).toEqual({
      type: 'mention',
      attrs: { kind: 'user', userId: '3', label: '서연' },
    });
  });
  it('MSG-03 채널에서는 @channel·@here도 제안하고 DM에서는 하지 않는다', () => {
    expect(
      suggestUsers('ch', { users, memberIds: null, me: '1', broadcast: true, labels }).map(
        (x) => x.id,
      ),
    ).toEqual(['@channel']);
    expect(
      suggestUsers('h', { users, memberIds: null, me: '1', broadcast: false, labels }),
    ).toEqual([]);
  });
});

describe('MSG-04 채널 자동완성', () => {
  it('MSG-04 앞부분 일치 먼저, DM은 빼고 채널 링크 노드를 넣는다', () => {
    const ch = (id: string, name: string, type = 'public') =>
      ({ id, name, type, purpose: null }) as SidebarChannelDto;
    const r = suggestChannels('dev', [ch('a', 'frontend-dev'), ch('b', 'dev'), ch('c', 'x', 'dm')]);
    expect(r.map((x) => x.label)).toEqual(['dev', 'frontend-dev']);
    expect(r[0]!.insert).toEqual({ type: 'channelLink', attrs: { channelId: 'b', label: 'dev' } });
  });
});

describe('SRCH-03 빠른 전환기 정렬', () => {
  const ch = (id: string, label: string, hasUnread = false): SwitchEntry => ({
    kind: 'channel',
    id,
    label,
    channel: { id, type: 'public', name: label, hasUnread, dmUserIds: null, joined: true },
  });
  beforeEach(() => localStorage.clear());
  it('SRCH-03 검색어가 없으면 최근 방문 순서', () => {
    expect(
      rankSwitch([ch('a', 'dev'), ch('b', 'ops'), ch('c', 'qa')], '', ['c', 'a']).map((e) => e.id),
    ).toEqual(['c', 'a']);
  });
  it('SRCH-03 앞부분 일치 > 단어 시작 > 포함, 같으면 최근 방문 > 안 읽음, 같은 대상은 한 번만', () => {
    const list = [
      ch('a', 'frontend'),
      ch('b', 'front-ops'),
      ch('c', 'my-front'),
      ch('d', 'backfront', true),
      ch('b', 'front-ops'),
    ];
    expect(rankSwitch(list, 'front', ['b']).map((e) => e.id)).toEqual(['b', 'a', 'c', 'd']);
  });
  it('SRCH-03 최근 방문은 기기에 10개까지 저장하고 다시 가면 맨 앞으로', () => {
    for (let i = 0; i < 12; i++) rememberVisit('u', 'w', `c${i}`);
    rememberVisit('u', 'w', 'c5');
    const r = recentVisits('u', 'w');
    expect(r).toHaveLength(10);
    expect(r[0]).toBe('c5');
  });
});
