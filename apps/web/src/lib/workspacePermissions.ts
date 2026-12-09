import type { AdminMemberDto, WorkspaceRole, WorkspaceSettingsDto } from '@weave/shared';

// 03 §12 권한 매트릭스의 화면 쪽 사본. 메뉴·버튼을 숨기는 데만 쓴다 — 최종 판단은 서버가 한다(ADM-03).

/** 워크스페이스 설정 변경·멤버 관리 화면에 들어갈 수 있는가 (관리자·소유자) */
export const canManageWorkspace = (role: WorkspaceRole | undefined) =>
  role === 'owner' || role === 'admin';

/** WS-03 초대 권한 설정 */
export const canInvite = (
  role: WorkspaceRole | undefined,
  settings: Pick<WorkspaceSettingsDto, 'whoCanInvite'> | undefined,
) => canManageWorkspace(role) || (settings?.whoCanInvite ?? 'members') === 'members';

type Target = Pick<AdminMemberDto, 'role' | 'status'> & { user: { id: string } };

export interface MemberActions {
  /** ADM-01 관리자 지정 (소유자만, 대상은 활성 일반 멤버) */
  makeAdmin: boolean;
  /** ADM-01 관리자 해제 (소유자만) */
  removeAdmin: boolean;
  /** ADM-02 비활성화: 관리자는 일반 멤버만, 소유자는 관리자도. 소유자·자기 자신은 안 된다 */
  deactivate: boolean;
  /** ADM-02 재활성화 (비활성화와 같은 권한) */
  reactivate: boolean;
  /** ADM-01 소유권 이전 (소유자만, 대상은 활성 멤버) */
  transfer: boolean;
}

export function memberActions(myRole: WorkspaceRole, myId: string, m: Target): MemberActions {
  const none: MemberActions = {
    makeAdmin: false,
    removeAdmin: false,
    deactivate: false,
    reactivate: false,
    transfer: false,
  };
  if (m.user.id === myId || m.role === 'owner' || m.status === 'left') return none;
  if (myRole !== 'owner' && myRole !== 'admin') return none;
  const owner = myRole === 'owner';
  // 관리자는 일반 멤버만 비활성화·재활성화할 수 있다
  const canToggle = owner || m.role === 'member';
  const active = m.status === 'active';
  return {
    makeAdmin: owner && active && m.role === 'member',
    removeAdmin: owner && active && m.role === 'admin',
    deactivate: canToggle && active,
    reactivate: canToggle && m.status === 'deactivated',
    transfer: owner && active,
  };
}

export const hasAnyAction = (a: MemberActions) => Object.values(a).some(Boolean);
