import { describe, expect, it } from 'vitest';
import type { WorkspaceRole } from '@weave/shared';
import { can, type Action, type PolicyContext } from './policy.js';

// 03 §12 권한 매트릭스: [동작, 멤버(관계 없음), 채널 멤버, 채널 생성자, 관리자, 소유자]
// 관계 열은 "일반 멤버 역할 + 해당 관계"일 때의 결과다.
type Row = [Action, PolicyContext, boolean, boolean, boolean, boolean, boolean];
const C = (c: PolicyContext) => c;
const MATRIX: Row[] = [
  // 동작, 추가 맥락, member, channelMember, creator, admin, owner
  ['channel.create', C({ workspaceAllowsMembers: true }), true, true, true, true, true],
  ['channel.create', C({ workspaceAllowsMembers: false }), false, false, false, true, true],
  ['channel.edit_topic', C({}), false, true, true, true, true],
  ['channel.rename', C({}), false, false, true, true, true],
  ['channel.add_member', C({}), false, true, true, true, true],
  ['channel.remove_member', C({}), false, false, true, true, true],
  ['channel.archive', C({}), false, false, true, true, true],
  ['channel.unarchive', C({}), false, false, false, true, true],
  ['channel.make_private', C({}), false, false, false, true, true],
  ['workspace.invite', C({ workspaceAllowsMembers: true }), true, true, true, true, true],
  ['workspace.invite', C({ workspaceAllowsMembers: false }), false, false, false, true, true],
  ['workspace.revoke_invite_link', C({}), false, false, false, true, true],
  ['workspace.revoke_invite_link', C({ isAuthor: true }), true, true, true, true, true],
  ['file.delete', C({}), false, false, false, true, true],
  ['file.delete', C({ isAuthor: true }), true, true, true, true, true],
  ['message.post', C({}), false, true, true, false, false],
  ['message.edit', C({}), false, false, false, false, false],
  ['message.edit', C({ isAuthor: true }), true, true, true, true, true],
  ['message.delete', C({}), false, false, false, true, true],
  ['message.delete', C({ isAuthor: true }), true, true, true, true, true],
];

const cases: Array<[string, WorkspaceRole, PolicyContext]> = [
  ['멤버', 'member', {}],
  ['채널 멤버', 'member', { isChannelMember: true }],
  ['채널 생성자', 'member', { isChannelMember: true, isChannelCreator: true }],
  ['관리자', 'admin', {}],
  ['소유자', 'owner', {}],
];

describe('ADM-03 권한 매트릭스 (03 §12)', () => {
  for (const [action, extra, ...expected] of MATRIX) {
    cases.forEach(([label, role, rel], i) => {
      it(`${action} ${JSON.stringify(extra)} — ${label}: ${expected[i] ? '허용' : '거부'}`, () => {
        expect(can({ role }, action, { ...rel, ...extra })).toBe(expected[i]);
      });
    });
  }
});
