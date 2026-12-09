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
}

type Rule = (role: WorkspaceRole, ctx: PolicyContext) => boolean;
const admin = (role: WorkspaceRole) => role === 'owner' || role === 'admin';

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
