import type { WorkspaceRole } from '@weave/shared';
import type { Actor } from '../auth/context.js';

// 03 §12 권한 매트릭스를 코드로 옮긴 정책 테이블. 테스트도 이 표에서 생성한다 (04 §8.2).
// 각 규칙은 "누가 할 수 있는가"를 역할과 관계(채널 멤버, 채널 생성자, 메시지 작성자)로 표현한다.

export interface PolicyContext {
  /** 해당 채널의 활성 멤버인가 */
  isChannelMember?: boolean;
  /** 채널을 만든 사람인가 */
  isChannelCreator?: boolean;
  /** 메시지 작성자인가 */
  isAuthor?: boolean;
  /** 워크스페이스 설정 whoCanCreateChannels / whoCanInvite */
  workspaceAllowsMembers?: boolean;
  /** ADM-01/02 대상 멤버의 역할 */
  targetRole?: WorkspaceRole;
  /** ADM-01/02 대상이 자기 자신인가 */
  isSelf?: boolean;
}

type Rule = (role: WorkspaceRole, ctx: PolicyContext) => boolean;
const admin = (role: WorkspaceRole) => role === 'owner' || role === 'admin';
/**
 * ADM-02 ⁴ 비활성화·재활성화: 소유자는 관리자·멤버를, 관리자는 일반 멤버만. 소유자와 자기 자신은 대상이 될 수 없다
 */
const manageMember: Rule = (role, c) =>
  !c.isSelf &&
  !!c.targetRole &&
  c.targetRole !== 'owner' &&
  (role === 'owner' || (role === 'admin' && c.targetRole === 'member'));

export const POLICY = {
  /** CH-01 ¹ 워크스페이스 설정이 "모든 멤버"일 때 */
  'channel.create': (role, c) => admin(role) || !!c.workspaceAllowsMembers,
  /** CH-02 ² 채널 멤버 */
  'channel.edit_topic': (role, c) => !!c.isChannelMember || admin(role),
  /** CH-02 */
  'channel.rename': (role, c) => !!c.isChannelCreator || admin(role),
  /** CH-04 ² */
  'channel.add_member': (role, c) => !!c.isChannelMember || admin(role),
  /** CH-04 */
  'channel.remove_member': (role, c) => !!c.isChannelCreator || admin(role),
  /** CH-05 */
  'channel.archive': (role, c) => !!c.isChannelCreator || admin(role),
  /** CH-05 */
  'channel.unarchive': (role) => admin(role),
  /** CH-02 공개 → 비공개 전환 */
  'channel.make_private': (role) => admin(role),
  /** WS-03 ³ 초대 권한 설정(whoCanInvite)이 "모든 멤버"일 때 */
  'workspace.invite': (role, c) => admin(role) || !!c.workspaceAllowsMembers,
  /** WS-03 초대 링크 폐기: 만든 사람(isAuthor) 또는 관리자 */
  'workspace.revoke_invite_link': (role, c) => !!c.isAuthor || admin(role),
  /** FILE-05 첨부 삭제: 올린 사람(isAuthor) 또는 관리자 */
  'file.delete': (role, c) => !!c.isAuthor || admin(role),
  /** WS-05 워크스페이스 설정(이름·아이콘·기본 채널·초대 권한·파일 한도) 변경 */
  'workspace.update_settings': (role) => admin(role),
  /** WS-05 slug 변경 (소유자만) */
  'workspace.change_slug': (role) => role === 'owner',
  /** ADM-01 소유권 이전 (소유자만) */
  'workspace.transfer_ownership': (role) => role === 'owner',
  /** ADM-01 관리자 화면 멤버 목록 (이메일·마지막 활동·비활성화된 멤버 포함) */
  'workspace.list_members': (role) => admin(role),
  /** ADM-01 관리자 지정·해제: 소유자만, 소유자 자신·자기 자신은 대상이 아니다 */
  'member.change_role': (role, c) =>
    role === 'owner' && !c.isSelf && !!c.targetRole && c.targetRole !== 'owner',
  /** ADM-02 ⁴ 멤버 비활성화 */
  'member.deactivate': manageMember,
  /** ADM-02 재활성화 (비활성화와 같은 권한) */
  'member.reactivate': manageMember,
  /** MSG-01 채널 멤버만 메시지를 쓸 수 있다 */
  'message.post': (_role, c) => !!c.isChannelMember,
  /** MSG-05 자기 메시지만 */
  'message.edit': (_role, c) => !!c.isAuthor,
  /** MSG-06 자기 메시지 또는 관리자 */
  'message.delete': (role, c) => !!c.isAuthor || admin(role),
} satisfies Record<string, Rule>;

export type Action = keyof typeof POLICY;

export function can(actor: Pick<Actor, 'role'>, action: Action, ctx: PolicyContext = {}): boolean {
  return POLICY[action](actor.role, ctx);
}
