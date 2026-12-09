import { LIMITS } from '@weave/shared';

/**
 * 사람이 아직 확정하지 않은 결정의 잠정 기본값 (document/08-human-actions.md §2).
 * 바꿀 때는 여기 한 곳만 고치고 08 문서를 "완료"로 옮긴 뒤 doc-sync로 관련 문서를 고친다.
 */
export const PROVISIONAL = {
  /**
   * D-Q6 (03 §17 Q6) 초대 권한을 "관리자만"으로 바꾸면 일반 멤버가 만든 **초대 링크를 폐기**한다.
   * 이메일 초대는 받는 사람이 정해져 있으므로 유지한다
   */
  revokeMemberInviteLinksWhenAdminsOnly: true,
  revokeMemberEmailInvitesWhenAdminsOnly: false,
  /** D-Q7 (03 §17 Q7) 나갔던 사람이 다시 들어오면 이 역할로 시작한다 (예전 역할을 돌려주지 않는다) */
  rejoinRole: 'member' as const,
  /**
   * D-Q8 (03 §17 Q8) 재전송·/sync에 참여 시점 하한을 두지 않는다 (현재 멤버십으로만 거른다, realtime/replay).
   * true로 바꾸려면 replay.admitEvent에 channel_members.joined_at 기준 하한을 넣어야 한다 — 지금은 표시용
   */
  replayJoinLowerBound: false,
  /**
   * D-ADM02 비활성화는 **그 워크스페이스만** 막는다: 세션은 폐기하지 않는다(다른 워크스페이스는 계속 쓴다).
   * Gateway가 member.deactivated(본인 대상)를 보낸 뒤 그 워크스페이스 구독을 빼고(연결은 유지),
   * WorkspaceGuard와 status='active' 조건이 REST·재전송·/sync를 막는다.
   * true로 바꾸면 그 사용자의 모든 세션을 폐기한다(session.revoked → 4001, 모든 워크스페이스에서 로그아웃)
   */
  deactivationRevokesSessions: false,
  /**
   * D-ADM02 보강(보안 검토): 비활성화로 **활성 워크스페이스가 하나도 남지 않으면** 그 사용자의 모든 세션을 폐기한다.
   * 쓸 곳이 없는 세션을 남기지 않기 위해서다. 계정 수준 차단(퇴사)은 Entra(IdP) 비활성화로 한다
   */
  revokeSessionsWhenNoActiveWorkspace: true,
  /** 비활성화된 사람이 만든 초대 링크도 폐기한다 (퇴사자 링크가 남지 않게) */
  deactivationRevokesInviteLinks: true,
  /** D-UNSUB (NOTI-06) 이메일 수신 거부 토큰 만료 없음 (null). 위조는 404 */
  unsubscribeTokenTtlMs: null as number | null,
  /** D-Q5 (03 §17 Q5) 파일 크기 기본값(MB). 워크스페이스 설정으로 바꿀 수 있다 */
  fileMaxSizeMbDefault: LIMITS.fileMaxSizeMbDefault,
  /**
   * D-Q3 (03 §17 Q3) 소프트 삭제한 메시지 본문을 이 기간(일) 뒤에 지운다. 행은 묘비로 남긴다
   * (seq·스레드 구조·답글 수 유지). 첨부는 지움 표시가 되어 file-cleanup이 스토리지와 행을 지운다 (jobs/retention.ts)
   */
  deletedMessageBodyRetentionDays: 30,
  /** D-RETENTION 만료·폐기된 이메일 초대·초대 링크를 지우기까지(일). 05·04에 정해진 값이 없어 잠정 */
  expiredInviteRetentionDays: 30,
  /** D-RETENTION 만료·폐기된 세션, 쓰거나 만료된 auth_tokens를 지우기까지의 여유(일) */
  expiredSessionRetentionDays: 7,
} as const;
