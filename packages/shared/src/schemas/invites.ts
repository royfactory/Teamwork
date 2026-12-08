import { z } from 'zod';
import { LIMITS, type InviteLinkExpiry } from '../constants/limits.js';
import { WorkspaceDto } from './workspaces.js';

// 초대 (WS-03). 누가 초대할 수 있는지는 workspaces.settings.whoCanInvite ("members" 기본 | "admins")

/** POST /workspaces/:wid/invites — 이메일 초대 (MailProvider로 발송, 개발은 Mailpit). 링크는 7일 유효 */
export const CreateEmailInvitesBody = z.object({
  emails: z
    .array(z.string().trim().toLowerCase().pipe(z.email()))
    .min(1)
    .max(LIMITS.inviteEmailsPerRequest),
});
export type CreateEmailInvitesBody = z.input<typeof CreateEmailInvitesBody>;

export const EmailInviteDto = z.object({
  id: z.uuid(),
  email: z.string(),
  invitedBy: z.uuid(),
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});
export type EmailInviteDto = z.infer<typeof EmailInviteDto>;

export const CreateEmailInvitesResponse = z.object({
  /** 새로 보냈거나(같은 이메일의 대기 중 초대는) 갱신해서 다시 보낸 초대 */
  invites: z.array(EmailInviteDto),
  /** 이미 멤버라서 건너뛴 이메일 (입력 중복은 조용히 합친다) */
  skipped: z.array(z.object({ email: z.string(), reason: z.literal('already_member') })),
});
export type CreateEmailInvitesResponse = z.infer<typeof CreateEmailInvitesResponse>;

const EXPIRY = ['1d', '7d', '30d', 'never'] as const satisfies readonly InviteLinkExpiry[];

/** POST /workspaces/:wid/invite-links */
export const CreateInviteLinkBody = z.object({
  expiresIn: z.enum(EXPIRY),
  /** null = 무제한 */
  maxUses: z.number().int().min(1).max(LIMITS.inviteLinkMaxUsesCap).nullable(),
});
export type CreateInviteLinkBody = z.infer<typeof CreateInviteLinkBody>;

export const InviteLinkDto = z.object({
  id: z.uuid(),
  /** URL에 들어가는 무작위 값. 초대 URL = {웹 origin}/invite/{token} */
  token: z.string(),
  createdBy: z.uuid(),
  expiresAt: z.iso.datetime().nullable(),
  maxUses: z.number().int().nullable(),
  useCount: z.number().int().nonnegative(),
  revokedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type InviteLinkDto = z.infer<typeof InviteLinkDto>;
// GET /workspaces/:wid/invite-links → InviteLinkDto[] (폐기·만료되지 않은 것, 최신순)
// DELETE /workspaces/:wid/invite-links/:id → 204 (폐기)

/** 초대 토큰 경로 값. 이메일 초대 토큰과 링크 토큰 모두 같은 경로를 쓴다 */
export const InviteToken = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/);

/**
 * GET /invites/:token — 초대 확인 (로그인 필요). 없는 토큰은 404,
 * 만료·폐기·사용 횟수 초과는 410 INVITE_INVALID
 */
export const InvitePreviewDto = z.object({
  kind: z.enum(['email', 'link']),
  workspace: WorkspaceDto.pick({ id: true, name: true, slug: true, iconUrl: true }),
  invitedBy: z.object({ userId: z.uuid(), name: z.string() }).nullable(),
  /** 이메일 초대면 받는 주소 (로그인한 계정과 다르면 수락할 수 없다: INVITE_EMAIL_MISMATCH) */
  email: z.string().nullable(),
  expiresAt: z.iso.datetime().nullable(),
  /** 이미 멤버면 수락 대신 바로 이동 */
  alreadyMember: z.boolean(),
});
export type InvitePreviewDto = z.infer<typeof InvitePreviewDto>;

/** POST /invites/:token/accept — 멱등 (이미 멤버면 같은 응답). #general과 기본 채널에 자동 참여 */
export const AcceptInviteResponse = z.object({
  workspace: WorkspaceDto,
  generalChannelId: z.uuid(),
});
export type AcceptInviteResponse = z.infer<typeof AcceptInviteResponse>;
