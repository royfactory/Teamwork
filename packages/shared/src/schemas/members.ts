import { z } from 'zod';
import { LIMITS } from '../constants/limits.js';
import { UserDto } from './users.js';
import { WorkspaceRole } from './workspaces.js';

// ADM-01/02, WS-06 워크스페이스 멤버 관리 (04 §6.2). 권한은 03 §12

export const MemberStatus = z.enum(['active', 'deactivated', 'left']);
export type MemberStatus = z.infer<typeof MemberStatus>;

/** 관리자 화면의 멤버 한 줄 (ADM-01: 이름, 이메일, 역할, 가입일, 마지막 활동) */
export const AdminMemberDto = z.object({
  user: UserDto,
  role: WorkspaceRole,
  status: MemberStatus,
  joinedAt: z.iso.datetime(),
  /** 마지막으로 이 워크스페이스 API를 쓴 시각 (5분 단위로 갱신). 없으면 null */
  lastActiveAt: z.iso.datetime().nullable(),
  deactivatedAt: z.iso.datetime().nullable(),
});
export type AdminMemberDto = z.infer<typeof AdminMemberDto>;

/**
 * GET /workspaces/:wid/members (ADM-01, 관리자·소유자만. 아니면 403).
 * q: 이름·표시 이름·이메일 부분 일치. status를 안 보내면 active + deactivated. 이름순
 */
export const ListMembersQuery = z.object({
  q: z.string().trim().max(100).optional(),
  role: WorkspaceRole.optional(),
  status: MemberStatus.optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(LIMITS.adminMembersPageSize),
});
export type ListMembersQuery = z.input<typeof ListMembersQuery>;

export const ListMembersResponse = z.object({
  members: z.array(AdminMemberDto),
  nextCursor: z.string().nullable(),
});
export type ListMembersResponse = z.infer<typeof ListMembersResponse>;

/**
 * PATCH /workspaces/:wid/members/:uid → AdminMemberDto. 한 번에 하나만:
 * - { role }: 관리자 지정·해제 (소유자만). 소유자 지정은 transfer-ownership으로
 * - { status: 'deactivated' }: 비활성화 (관리자는 일반 멤버만, 소유자는 관리자도). 소유자·자기 자신은 안 된다
 * - { status: 'active' }: 재활성화 (비활성화와 같은 권한). 이전 채널 멤버십이 그대로 돌아온다
 */
export const UpdateMemberBody = z.union([
  z.object({ role: z.enum(['admin', 'member']) }).strict(),
  z.object({ status: z.enum(['active', 'deactivated']) }).strict(),
]);
export type UpdateMemberBody = z.infer<typeof UpdateMemberBody>;

/** POST /workspaces/:wid/transfer-ownership (ADM-01, 소유자만) → WorkspaceDetailDto. 이전 소유자는 관리자가 된다 */
export const TransferOwnershipBody = z.object({
  userId: z.uuid(),
  /** 비밀번호 재확인. 틀리면 403 PASSWORD_CONFIRMATION_FAILED */
  password: z.string().min(1).max(200),
});
export type TransferOwnershipBody = z.infer<typeof TransferOwnershipBody>;

// POST /workspaces/:wid/leave → 204 (WS-06). 소유자는 409 OWNER_MUST_TRANSFER
