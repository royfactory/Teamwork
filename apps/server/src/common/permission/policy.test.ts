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

// 03 §12 ADM 행: 워크스페이스 설정 변경 / 멤버 비활성화(⁴ 관리자는 일반 멤버만) / 관리자 지정·해제 / slug 변경·소유권 이전
const ROLES: WorkspaceRole[] = ['member', 'admin', 'owner'];
const WS_ACTIONS: Array<[Action, Record<WorkspaceRole, boolean>]> = [
  ['workspace.update_settings', { member: false, admin: true, owner: true }],
  ['workspace.list_members', { member: false, admin: true, owner: true }],
  ['workspace.change_slug', { member: false, admin: false, owner: true }],
  ['workspace.transfer_ownership', { member: false, admin: false, owner: true }],
];
/** [행위자, 대상] → 허용 여부. 자기 자신은 별도 */
const MEMBER_ACTIONS: Array<[Action, Record<`${WorkspaceRole}>${WorkspaceRole}`, boolean>]> = [
  [
    'member.deactivate',
    {
      'member>member': false,
      'member>admin': false,
      'member>owner': false,
      'admin>member': true,
      'admin>admin': false,
      'admin>owner': false,
      'owner>member': true,
      'owner>admin': true,
      'owner>owner': false,
    },
  ],
  [
    'member.change_role',
    {
      'member>member': false,
      'member>admin': false,
      'member>owner': false,
      'admin>member': false,
      'admin>admin': false,
      'admin>owner': false,
      'owner>member': true,
      'owner>admin': true,
      'owner>owner': false,
    },
  ],
];

describe('ADM-01 ADM-02 WS-05 권한 매트릭스 (03 §12 관리 행)', () => {
  for (const [action, expected] of WS_ACTIONS)
    for (const role of ROLES)
      it(`${action} — ${role}: ${expected[role] ? '허용' : '거부'}`, () => {
        expect(can({ role }, action)).toBe(expected[role]);
      });
  for (const [action, expected] of [
    ...MEMBER_ACTIONS,
    ['member.reactivate', MEMBER_ACTIONS[0]![1]] as const,
  ])
    for (const actor of ROLES)
      for (const target of ROLES) {
        const want = expected[`${actor}>${target}`];
        it(`${action} — ${actor} → ${target}: ${want ? '허용' : '거부'}`, () => {
          expect(can({ role: actor }, action, { targetRole: target })).toBe(want);
        });
        it(`${action} — ${actor} → 자기 자신(${target}): 거부`, () => {
          expect(can({ role: actor }, action, { targetRole: target, isSelf: true })).toBe(false);
        });
      }
});
