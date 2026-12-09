import type { BootstrapResponse, UserDto, WeaveEvent, WorkspaceInfoDto } from '@weave/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { displayName } from '../lib/names';
import { reduceRailEvent } from './rail';
import { activeUsers, useWorkspaces } from './workspace';

const W = '0190f0b6-0000-7000-8000-00000000000a';
const ME = '0190f0b6-0000-7000-8000-000000000001';
const BOB = '0190f0b6-0000-7000-8000-000000000002';
const GONE = '0190f0b6-0000-7000-8000-000000000003';

const user = (id: string, name: string): UserDto => ({
  id,
  email: `${name}@sae-a.test`,
  name,
  displayName: null,
  title: null,
  timezone: 'Asia/Seoul',
  avatarUrl: null,
  statusEmoji: null,
  statusText: null,
});
const settings = {
  whoCanInvite: 'members' as const,
  whoCanCreateChannels: 'members' as const,
  maxFileSizeMb: 100,
  defaultChannelIds: [],
};
const boot: BootstrapResponse = {
  workspace: {
    id: W,
    name: '세아',
    slug: 'sae-a',
    iconUrl: null,
    role: 'admin',
    ownerId: BOB,
    settings,
  },
  me: { userId: ME, role: 'admin' },
  channels: [],
  users: [user(ME, '나'), user(BOB, '밥')],
  inactiveUsers: [
    {
      user: { id: GONE, name: '퇴사자', displayName: null, avatarUrl: null },
      status: 'deactivated',
    },
  ],
  eventSeq: 10,
};
let seq = 10;
const ev = (e: Omit<WeaveEvent, 'wid' | 'seq'>) => ({ ...e, wid: W, seq: ++seq }) as WeaveEvent;
const ws = () => useWorkspaces.getState().byWs[W]!;
const apply = (e: WeaveEvent) => useWorkspaces.getState().apply(e);

beforeEach(() => {
  seq = 10;
  useWorkspaces.setState({ byWs: {} });
  useWorkspaces.getState().load(boot);
});

describe('ADM-02 WS-06 비활성 멤버 표시', () => {
  it('ADM-02 bootstrap inactiveUsers는 이름 옆에 "(비활성화됨)"을 붙이고, 멘션·DM·선택 목록(activeUsers)에서는 뺀다', () => {
    expect(displayName(ws().users[GONE])).toBe('퇴사자 (비활성화됨)');
    expect(displayName(ws().users[BOB])).toBe('밥');
    expect(activeUsers(ws()).map((u) => u.id)).toEqual([ME, BOB]);
  });

  it('ADM-02 member.deactivated: 다른 사람은 비활성으로 옮기고, 같은 이벤트를 두 번 받아도 결과가 같다', () => {
    const e = ev({ type: 'member.deactivated', data: { userId: BOB } });
    apply(e);
    const once = ws();
    apply(e);
    expect(ws()).toBe(once);
    expect(displayName(ws().users[BOB])).toBe('밥 (비활성화됨)');
    expect(activeUsers(ws()).map((u) => u.id)).toEqual([ME]);
    expect(ws().removed).toBeUndefined();
  });

  it('ADM-02 member.reactivated: 활성 목록으로 되돌린다 (역할도)', () => {
    apply(ev({ type: 'member.deactivated', data: { userId: BOB } }));
    apply(ev({ type: 'member.reactivated', data: { user: user(BOB, '밥'), role: 'member' } }));
    expect(displayName(ws().users[BOB])).toBe('밥');
    expect(activeUsers(ws()).map((u) => u.id)).toContain(BOB);
  });

  it('ADM-02 비활성 사용자의 user.updated도 표식을 유지한다', () => {
    apply(ev({ type: 'member.deactivated', data: { userId: BOB } }));
    apply(ev({ type: 'user.updated', data: { user: { ...user(BOB, '밥'), title: '팀장' } } }));
    expect(ws().users[BOB]!.inactive).toBe('deactivated');
  });

  it('ADM-02 WS-06 내가 비활성화되거나 나가면 removed로 표시한다 (셸이 다른 워크스페이스로 옮긴다)', () => {
    apply(ev({ type: 'member.deactivated', data: { userId: ME } }));
    expect(ws().removed).toBe('deactivated');
    useWorkspaces.getState().load(boot);
    apply(ev({ type: 'member.left', data: { userId: ME } }));
    expect(ws().removed).toBe('left');
    useWorkspaces.getState().drop(W);
    expect(useWorkspaces.getState().byWs[W]).toBeUndefined();
  });

  it('WS-06 member.left: 나간 사람은 선택 목록에서 빠지지만 이름에 표식을 붙이지 않는다', () => {
    apply(ev({ type: 'member.left', data: { userId: BOB } }));
    expect(ws().users[BOB]!.inactive).toBe('left');
    expect(displayName(ws().users[BOB])).toBe('밥');
    expect(activeUsers(ws()).map((u) => u.id)).toEqual([ME]);
  });

  it('ADM-02 시스템 메시지는 표식 없는 이름으로 자연스럽게 읽힌다', async () => {
    const { systemText } = await import('../features/channel/MessageRow');
    apply(ev({ type: 'member.deactivated', data: { userId: BOB } }));
    const m = {
      kind: 'system',
      systemType: 'archived',
      systemData: { userId: BOB },
    } as unknown as Parameters<typeof systemText>[0];
    expect(systemText(m, ws().users)).toBe('밥님이 채널을 보관했습니다');
  });
});

describe('ADM-01 역할 변경', () => {
  it('ADM-01 member.role_changed: 내 역할이면 me·workspace 역할을 함께 바꾼다 (관리 메뉴 재평가)', () => {
    apply(ev({ type: 'member.role_changed', data: { userId: ME, role: 'member' } }));
    expect(ws().me.role).toBe('member');
    expect(ws().workspace.role).toBe('member');
    apply(ev({ type: 'member.role_changed', data: { userId: BOB, role: 'admin' } }));
    expect(ws().me.role).toBe('member');
  });
});

describe('WS-05 workspace.updated', () => {
  const info: WorkspaceInfoDto = {
    id: W,
    name: '세아상역',
    slug: 'sae-a-hq',
    iconUrl: null,
    iconUrls: null,
    ownerId: BOB,
    settings: { ...settings, maxFileSizeMb: 20, whoCanInvite: 'admins' },
  };
  it('WS-05 이름·slug·설정을 바꾸고 내 역할은 유지한다. 파일 한도는 업로드 사전 검사(maxFileSizeMb)에 바로 쓴다', () => {
    const e = ev({ type: 'workspace.updated', data: { workspace: info } });
    apply(e);
    apply(e);
    expect(ws().workspace).toMatchObject({ name: '세아상역', slug: 'sae-a-hq', role: 'admin' });
    expect(ws().workspace.settings?.whoCanInvite).toBe('admins');
    expect(ws().maxFileSizeMb).toBe(20);
  });

  it('WS-05 bootstrap의 settings.maxFileSizeMb를 한도로 쓴다', () => {
    useWorkspaces.getState().load({
      ...boot,
      workspace: { ...boot.workspace, settings: { ...settings, maxFileSizeMb: 7 } },
    });
    expect(ws().maxFileSizeMb).toBe(7);
  });

  it('WS-05 REST 응답(setWorkspace) 뒤에 같은 이벤트가 와도 결과가 같다', () => {
    useWorkspaces.getState().setWorkspace(W, { ...info, role: 'admin' });
    const before = ws().workspace;
    apply(ev({ type: 'workspace.updated', data: { workspace: info } }));
    expect(ws().workspace).toEqual(before);
  });
});

describe('WS-02 ADM 레일 요약 (안 불러온 워크스페이스)', () => {
  const s = { hasUnread: false, mentionCount: 0 };
  it('WS-05 ADM-01 workspace.updated, 내 역할 변경·비활성화·나가기면 목록을 다시 받는다(stale)', () => {
    const e = (x: Omit<WeaveEvent, 'wid' | 'seq'>) => ({ ...x, wid: W, seq: 1 }) as WeaveEvent;
    expect(
      reduceRailEvent(
        s,
        e({ type: 'workspace.updated', data: { workspace: {} as WorkspaceInfoDto } }),
        ME,
      ).stale,
    ).toBe(true);
    expect(
      reduceRailEvent(s, e({ type: 'member.deactivated', data: { userId: ME } }), ME).stale,
    ).toBe(true);
    expect(reduceRailEvent(s, e({ type: 'member.left', data: { userId: BOB } }), ME).stale).toBe(
      false,
    );
    expect(
      reduceRailEvent(
        s,
        e({ type: 'member.role_changed', data: { userId: ME, role: 'admin' } }),
        ME,
      ).stale,
    ).toBe(true);
  });
});
