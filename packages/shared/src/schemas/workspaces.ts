import { z } from 'zod';
import { IMAGE_MIME_TYPES, LIMITS } from '../constants/limits.js';
import { ChannelDto, SidebarChannelDto } from './channels.js';
import { DraftDto } from './drafts.js';
import { UploadTarget } from './files.js';
import { NotificationPrefsDto } from './notifications.js';
import { UserDto } from './users.js';

export const WorkspaceRole = z.enum(['owner', 'admin', 'member']);
export type WorkspaceRole = z.infer<typeof WorkspaceRole>;

/** WS-05 아이콘 크기별 서명 URL (아바타와 같은 방식, 24~48시간 유효). 없으면 null(이니셜 아이콘) */
export const WorkspaceIconUrls = z.object({
  s32: z.url(),
  s72: z.url(),
  s192: z.url(),
  expiresAt: z.iso.datetime(),
});
export type WorkspaceIconUrls = z.infer<typeof WorkspaceIconUrls>;

export const WorkspaceDto = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  /** 하위 호환: iconUrls.s192와 같은 값 */
  iconUrl: z.string().nullable(),
  /** WS-05 (ADM) */
  iconUrls: WorkspaceIconUrls.nullable().optional(),
  role: WorkspaceRole,
});
export type WorkspaceDto = z.infer<typeof WorkspaceDto>;

/** WS-03/05 05 workspaces.settings */
export const WhoCan = z.enum(['members', 'admins']);
export const WorkspaceSettingsDto = z.object({
  /** WS-03 초대 권한 */
  whoCanInvite: WhoCan,
  /** CH-01 채널 생성 권한 */
  whoCanCreateChannels: WhoCan,
  /** FILE-01 파일 하나의 한도(MB). 기본 100 (03 §17 Q5) */
  maxFileSizeMb: z.number().int().positive(),
  /** WS-03 새 멤버가 자동으로 들어가는 채널(#general은 항상). 공개·보관 안 된 채널 */
  defaultChannelIds: z.array(z.uuid()),
});
export type WorkspaceSettingsDto = z.infer<typeof WorkspaceSettingsDto>;

/** workspace.updated 페이로드: 보는 사람과 무관한 워크스페이스 정보 (role 없음) */
export const WorkspaceInfoDto = WorkspaceDto.omit({ role: true }).extend({
  ownerId: z.uuid(),
  settings: WorkspaceSettingsDto,
});
export type WorkspaceInfoDto = z.infer<typeof WorkspaceInfoDto>;

/** GET·PATCH /workspaces/:wid (WS-05). bootstrap.workspace도 이 모양이다 */
export const WorkspaceDetailDto = WorkspaceInfoDto.extend({ role: WorkspaceRole });
export type WorkspaceDetailDto = z.infer<typeof WorkspaceDetailDto>;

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

/**
 * PATCH /workspaces/:wid (WS-05). 관리자: 이름·초대 권한·채널 생성 권한·파일 한도·기본 채널. slug는 소유자만.
 * whoCanInvite를 admins로 바꾸면 일반 멤버가 만든 초대 링크는 폐기된다(이메일 초대는 유지, 03 §17 Q6 잠정)
 */
export const UpdateWorkspaceBody = z
  .object({
    name: z.string().trim().min(1).max(LIMITS.workspaceNameMaxLength),
    slug: z.string().trim().toLowerCase().regex(WORKSPACE_SLUG, '영소문자·숫자·하이픈 3~30자'),
    whoCanInvite: WhoCan,
    whoCanCreateChannels: WhoCan,
    maxFileSizeMb: z.number().int().min(1).max(LIMITS.fileMaxSizeMbMax),
    defaultChannelIds: z.array(z.uuid()).max(LIMITS.defaultChannelsMax),
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, '바꿀 값이 없습니다');
export type UpdateWorkspaceBody = z.input<typeof UpdateWorkspaceBody>;

/** GET /workspaces/by-slug/:slug (WS-05) — 이전 slug(30일)면 redirected=true, slug는 현재 값 */
export const ResolveSlugResponse = z.object({
  workspaceId: z.uuid(),
  slug: z.string(),
  redirected: z.boolean(),
});
export type ResolveSlugResponse = z.infer<typeof ResolveSlugResponse>;

/** POST /workspaces/:wid/icon (WS-05, 관리자) → PrepareWorkspaceIconResponse. 완료는 POST .../icon/complete { uploadId } */
export const PrepareWorkspaceIconBody = z.object({
  size: z
    .number()
    .int()
    .positive()
    .max(LIMITS.workspaceIconMaxSizeMb * 1024 * 1024),
  mime: z.enum(IMAGE_MIME_TYPES),
});
export type PrepareWorkspaceIconBody = z.infer<typeof PrepareWorkspaceIconBody>;
export const PrepareWorkspaceIconResponse = z.object({ uploadId: z.uuid(), upload: UploadTarget });
export type PrepareWorkspaceIconResponse = z.infer<typeof PrepareWorkspaceIconResponse>;
export const CompleteWorkspaceIconBody = z.object({ uploadId: z.uuid() });
export type CompleteWorkspaceIconBody = z.infer<typeof CompleteWorkspaceIconBody>;

/**
 * ADM-02/WS-06 비활성화·나간 멤버의 이름 표시용 최소 프로필 (이메일·직함·상태·방해금지는 주지 않는다, 보안 검토)
 */
export const InactiveUserDto = UserDto.pick({
  id: true,
  name: true,
  displayName: true,
  avatarUrl: true,
  avatarUrls: true,
});
export type InactiveUserDto = z.infer<typeof InactiveUserDto>;

/** GET /workspaces/:wid/bootstrap (04 §6.3) — 요청 한 번으로 사이드바를 그린다 */
export const BootstrapResponse = z.object({
  /** ADM부터 서버는 WorkspaceDetailDto(ownerId·settings 포함)를 준다. 이전 서버 응답과 호환되도록 두 필드는 optional */
  workspace: WorkspaceDto.extend({
    ownerId: z.uuid().optional(),
    settings: WorkspaceSettingsDto.optional(),
  }),
  me: z.object({
    userId: z.uuid(),
    role: WorkspaceRole,
    /** PRES-01 수동 자리비움 중인가 (M2) */
    manualAway: z.boolean().optional(),
  }),
  channels: z.array(SidebarChannelDto),
  /** 활성 멤버 (멘션 자동완성·DM 대상은 이 목록만 쓴다) */
  users: z.array(UserDto),
  /**
   * ADM-02/WS-06 비활성화됐거나 나간 멤버. 남아 있는 메시지의 이름 표시 전용 — "(비활성화됨)"을 붙인다.
   * 멘션 자동완성·DM 대상·멤버 선택에는 넣지 않는다
   */
  inactiveUsers: z
    .array(z.object({ user: InactiveUserDto, status: z.enum(['deactivated', 'left']) }))
    .optional(),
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
