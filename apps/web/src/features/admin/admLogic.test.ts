import type { AdminMemberDto, ListMembersResponse, WorkspaceRole } from '@weave/shared';
import { describe, expect, it } from 'vitest';
import { memberPatchFromEvent, membersPath, patchPages } from './memberCache';
import { settingsDiff } from './WorkspaceSettingsPanel';
import { slugTarget } from '../shell/SlugRedirect';
import { workspaceIconSrc } from '../../lib/avatar';
import {
  canInvite,
  canManageWorkspace,
  hasAnyAction,
  memberActions,
} from '../../lib/workspacePermissions';

const ME = '0190f0b6-0000-7000-8000-000000000001';
const OTHER = '0190f0b6-0000-7000-8000-000000000002';
const target = (role: WorkspaceRole, status: AdminMemberDto['status'] = 'active', id = OTHER) => ({
  user: { id },
  role,
  status,
});

describe('ADM-01 ADM-02 §12 권한 매트릭스 (화면)', () => {
  it('ADM-01 관리 화면 진입은 관리자·소유자만', () => {
    expect(canManageWorkspace('owner')).toBe(true);
    expect(canManageWorkspace('admin')).toBe(true);
    expect(canManageWorkspace('member')).toBe(false);
  });

  it('ADM-01 소유자만 관리자를 지정·해제한다. 관리자는 일반 멤버의 역할을 바꿀 수 없다', () => {
    expect(memberActions('owner', ME, target('member'))).toMatchObject({
      makeAdmin: true,
      removeAdmin: false,
      transfer: true,
    });
    expect(memberActions('owner', ME, target('admin'))).toMatchObject({
      makeAdmin: false,
      removeAdmin: true,
    });
    const byAdmin = memberActions('admin', ME, target('member'));
    expect(byAdmin.makeAdmin || byAdmin.removeAdmin || byAdmin.transfer).toBe(false);
  });

  it('ADM-02 관리자는 일반 멤버만 비활성화하고, 관리자 비활성화는 소유자만. 소유자·자기 자신은 대상이 아니다', () => {
    expect(memberActions('admin', ME, target('member')).deactivate).toBe(true);
    expect(memberActions('admin', ME, target('admin')).deactivate).toBe(false);
    expect(memberActions('owner', ME, target('admin')).deactivate).toBe(true);
    expect(hasAnyAction(memberActions('owner', ME, target('owner')))).toBe(false);
    expect(hasAnyAction(memberActions('owner', ME, target('member', 'active', ME)))).toBe(false);
    expect(hasAnyAction(memberActions('member', ME, target('member')))).toBe(false);
  });

  it('ADM-02 비활성화된 사람은 재활성화만, 나간 사람은 아무 동작도 없다', () => {
    expect(memberActions('admin', ME, target('member', 'deactivated'))).toEqual({
      makeAdmin: false,
      removeAdmin: false,
      deactivate: false,
      reactivate: true,
      transfer: false,
    });
    expect(memberActions('admin', ME, target('admin', 'deactivated')).reactivate).toBe(false);
    expect(hasAnyAction(memberActions('owner', ME, target('member', 'left')))).toBe(false);
  });

  it('WS-03 초대 버튼: 설정이 "관리자만"이면 일반 멤버에게 숨긴다', () => {
    expect(canInvite('member', { whoCanInvite: 'admins' })).toBe(false);
    expect(canInvite('admin', { whoCanInvite: 'admins' })).toBe(true);
    expect(canInvite('member', undefined)).toBe(true);
  });
});

describe('ADM-01 멤버 목록 캐시', () => {
  const m = (id: string, role: WorkspaceRole = 'member'): AdminMemberDto => ({
    user: {
      id,
      email: 'a@sae-a.test',
      name: 'a',
      displayName: null,
      title: null,
      timezone: 'Asia/Seoul',
      avatarUrl: null,
      statusEmoji: null,
      statusText: null,
    },
    role,
    status: 'active',
    joinedAt: '2026-12-01T00:00:00.000Z',
    lastActiveAt: null,
    deactivatedAt: null,
  });
  const data = {
    pages: [{ members: [m(ME), m(OTHER)], nextCursor: null } satisfies ListMembersResponse],
    pageParams: [null],
  };

  it('ADM-01 검색·역할·상태 필터와 커서를 쿼리로 만든다', () => {
    expect(membersPath('w', { q: ' 김 ', role: 'admin', status: 'deactivated' }, 'c1')).toBe(
      '/workspaces/w/members?q=%EA%B9%80&role=admin&status=deactivated&cursor=c1',
    );
    expect(membersPath('w', {})).toBe('/workspaces/w/members');
  });

  it('ADM-01 ADM-02 이벤트를 목록에 반영하고, 두 번 받아도 결과가 같다', () => {
    const e = { wid: 'w', seq: 1, type: 'member.deactivated', data: { userId: OTHER } } as const;
    const p = memberPatchFromEvent(e)!;
    const once = patchPages(data, p.userId, p.fn)!;
    expect(once.pages[0]!.members[1]!.status).toBe('deactivated');
    expect(patchPages(once, p.userId, p.fn)!.pages[0]!.members[1]).toBe(once.pages[0]!.members[1]);
    const role = memberPatchFromEvent({
      wid: 'w',
      seq: 2,
      type: 'member.role_changed',
      data: { userId: ME, role: 'admin' },
    })!;
    expect(patchPages(data, role.userId, role.fn)!.pages[0]!.members[0]!.role).toBe('admin');
    // 목록에 없는 사람이면 같은 객체
    expect(patchPages(data, 'nobody', role.fn)).toBe(data);
  });
});

describe('WS-05 설정·slug·아이콘', () => {
  const base = {
    name: '세아',
    slug: 'sae-a',
    settings: {
      whoCanInvite: 'members' as const,
      whoCanCreateChannels: 'members' as const,
      maxFileSizeMb: 100,
      defaultChannelIds: ['a', 'b'],
    },
  };
  it('WS-05 바뀐 값만 보내고, slug는 소유자일 때만 넣는다', () => {
    expect(
      settingsDiff(
        base,
        { ...base, settings: { ...base.settings, defaultChannelIds: ['b', 'a'] } },
        true,
      ),
    ).toBeNull();
    expect(
      settingsDiff(
        base,
        {
          ...base,
          name: ' 세아상역 ',
          slug: 'Sae-A-HQ',
          settings: { ...base.settings, maxFileSizeMb: 50 },
        },
        true,
      ),
    ).toEqual({ name: '세아상역', slug: 'sae-a-hq', maxFileSizeMb: 50 });
    expect(settingsDiff(base, { ...base, slug: 'other' }, false)).toBeNull();
  });

  it('WS-05 slug 주소 → ID 주소 (나머지 경로·쿼리 유지)', () => {
    expect(slugTarget({ workspaceId: 'W1' }, '')).toBe('/w/W1');
    expect(slugTarget({ workspaceId: 'W1' }, 'c/C1', '?m=M1')).toBe('/w/W1/c/C1?m=M1');
  });

  it('WS-05 레일 아이콘은 칸 크기 × 화면 배율에 맞는 크기를 고르고, 만료되면 이니셜', () => {
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const w = {
      iconUrl: 'https://x/192',
      iconUrls: {
        s32: 'https://x/32',
        s72: 'https://x/72',
        s192: 'https://x/192',
        expiresAt: future,
      },
    };
    expect(workspaceIconSrc(w, 40, 1)).toBe('https://x/72');
    expect(workspaceIconSrc(w, 16, 2)).toBe('https://x/32');
    expect(workspaceIconSrc(w, 40, 2)).toBe('https://x/192');
    expect(
      workspaceIconSrc(
        { ...w, iconUrls: { ...w.iconUrls, expiresAt: '2000-01-01T00:00:00.000Z' } },
        40,
      ),
    ).toBeNull();
    expect(workspaceIconSrc({ iconUrl: null, iconUrls: null }, 40)).toBeNull();
  });
});
