import { z } from 'zod';

export const UserDto = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
  displayName: z.string().nullable(),
  title: z.string().nullable(),
  timezone: z.string(),
  avatarUrl: z.string().nullable(),
  /** PRES-03 이모지 단축 이름 */
  statusEmoji: z.string().nullable(),
  statusText: z.string().nullable(),
  /** PRES-03 상태 만료 시각 (null = 지우지 않음). 지나면 서버가 지우고 user.updated를 낸다 */
  statusExpiresAt: z.iso.datetime().nullable().optional(),
  /**
   * AUTH-06 크기별 아바타 서명 URL (24시간 유효, bootstrap·user.updated로 새로 받는다). 없으면 null(이니셜 아바타).
   * avatarUrl은 하위 호환용으로 192px과 같은 값이다
   */
  avatarUrls: z
    .object({ s32: z.url(), s72: z.url(), s192: z.url(), expiresAt: z.iso.datetime() })
    .nullable()
    .optional(),
  /**
   * NOTI-05 지금 방해금지 중이면 끝나는 시각(수동·스케줄 중 늦은 쪽), 아니면 null.
   * 다른 사람에게 zzz 표시와 "현재 방해금지 중입니다" 안내에 쓴다. 시작·끝날 때 서버가 user.updated를 낸다
   */
  dndUntil: z.iso.datetime().nullable().optional(),
});
export type UserDto = z.infer<typeof UserDto>;

export const MeDto = UserDto.extend({ locale: z.string() });
export type MeDto = z.infer<typeof MeDto>;

/** PATCH /me (AUTH-06). null이면 지운다 */
export const UpdateMeBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    displayName: z.string().trim().max(80).nullable(),
    title: z.string().trim().max(100).nullable(),
    timezone: z.string().min(1).max(64),
  })
  .partial();
export type UpdateMeBody = z.infer<typeof UpdateMeBody>;
