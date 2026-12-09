import { z } from 'zod';
import { LIMITS } from '../constants/limits.js';
import { ChannelDto, SidebarChannelDto } from './channels.js';
import { DraftDto } from './drafts.js';
import { NotificationPrefsDto } from './notifications.js';
import { UserDto } from './users.js';

export const WorkspaceRole = z.enum(['owner', 'admin', 'member']);
export type WorkspaceRole = z.infer<typeof WorkspaceRole>;

export const WorkspaceDto = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  iconUrl: z.string().nullable(),
  role: WorkspaceRole,
});
export type WorkspaceDto = z.infer<typeof WorkspaceDto>;

/** GET /workspaces 항목 (WS-02): 레일 아이콘의 안 읽음 점·멘션 뱃지용 요약을 함께 준다 */
export const WorkspaceListItemDto = WorkspaceDto.extend({
  hasUnread: z.boolean(),
  mentionCount: z.number().int().nonnegative(),
});
export type WorkspaceListItemDto = z.infer<typeof WorkspaceListItemDto>;

export const WORKSPACE_SLUG = /^[a-z0-9-]{3,30}$/;

/** POST /workspaces (WS-01) */
export const CreateWorkspaceBody = z.object({
  name: z.string().trim().min(1).max(LIMITS.workspaceNameMaxLength),
  slug: z.string().trim().toLowerCase().regex(WORKSPACE_SLUG, '영소문자·숫자·하이픈 3~30자'),
});
export type CreateWorkspaceBody = z.input<typeof CreateWorkspaceBody>;

export const CreateWorkspaceResponse = z.object({
  workspace: WorkspaceDto,
  generalChannel: ChannelDto,
});
export type CreateWorkspaceResponse = z.infer<typeof CreateWorkspaceResponse>;

/** GET /workspaces/:wid/bootstrap (04 §6.3) — 요청 한 번으로 사이드바를 그린다 */
export const BootstrapResponse = z.object({
  workspace: WorkspaceDto,
  me: z.object({
    userId: z.uuid(),
    role: WorkspaceRole,
    /** PRES-01 수동 자리비움 중인가 (M2) */
    manualAway: z.boolean().optional(),
  }),
  channels: z.array(SidebarChannelDto),
  users: z.array(UserDto),
  /** THR-05 사이드바 "스레드": 안 읽은 답글이 있는 팔로우 스레드 수 (M2) */
  threads: z.object({ unreadCount: z.number().int().nonnegative() }).optional(),
  /** NOTI-02 사이드바 "Activity": 안 읽은 항목 수 (M2) */
  activity: z.object({ unreadCount: z.number().int().nonnegative() }).optional(),
  /** MSG-10 내 임시 저장 (최근 수정순, 최대 200). 사이드바 ✏️ 표시와 입력창 복원에 쓴다 (M2) */
  drafts: z.array(DraftDto).optional(),
  /** NOTI-03 이 워크스페이스에서의 내 알림 설정 (M3) */
  notifications: NotificationPrefsDto.optional(),
  /** FILE-01 업로드 전에 클라이언트가 막을 한도 (M3). maxFileSizeMb = workspaces.settings.maxFileSizeMb */
  limits: z.object({ maxFileSizeMb: z.number().int().positive() }).optional(),
  /** 이 값 다음부터 WebSocket 이벤트를 이어 받는다 */
  eventSeq: z.number().int().nonnegative(),
});
export type BootstrapResponse = z.infer<typeof BootstrapResponse>;
