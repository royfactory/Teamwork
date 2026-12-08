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
