import { describe, expect, it } from 'vitest';
import { EVENT_PAYLOADS } from '../events/catalog.js';
import { ListMembersQuery, UpdateMemberBody } from './members.js';
import { UpdateWorkspaceBody } from './workspaces.js';

describe('ADM 계약', () => {
  it('WS-05 설정 변경: 빈 본문·범위 밖 파일 한도는 거절, slug는 소문자로', () => {
    expect(UpdateWorkspaceBody.safeParse({}).success).toBe(false);
    expect(UpdateWorkspaceBody.safeParse({ maxFileSizeMb: 0 }).success).toBe(false);
    expect(UpdateWorkspaceBody.safeParse({ maxFileSizeMb: 5000 }).success).toBe(false);
    expect(UpdateWorkspaceBody.parse({ slug: 'New-Slug' }).slug).toBe('new-slug');
    expect(UpdateWorkspaceBody.safeParse({ whoCanInvite: 'everyone' }).success).toBe(false);
  });

  it('ADM-01 ADM-02 멤버 변경은 역할 또는 상태 하나만, 소유자 지정은 안 된다', () => {
    expect(UpdateMemberBody.safeParse({ role: 'admin' }).success).toBe(true);
    expect(UpdateMemberBody.safeParse({ status: 'deactivated' }).success).toBe(true);
    expect(UpdateMemberBody.safeParse({ role: 'owner' }).success).toBe(false);
    expect(UpdateMemberBody.safeParse({ role: 'admin', status: 'active' }).success).toBe(false);
    expect(ListMembersQuery.parse({}).limit).toBe(50);
  });

  it('ADM-02 WS-05 이벤트 카탈로그에 관리 이벤트가 있다', () => {
    for (const t of [
      'workspace.updated',
      'member.role_changed',
      'member.deactivated',
      'member.reactivated',
      'member.left',
    ])
      expect(t in EVENT_PAYLOADS).toBe(true);
  });
});
