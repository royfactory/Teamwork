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

/** UX-07 화면 언어. 웹 `apps/web/src/i18n/locales/*.json`과 같은 목록 */
export const UserLocale = z.enum(['ko', 'en']);
export type UserLocale = z.infer<typeof UserLocale>;

/**
 * 본인만 보는 프로필 (GET·PATCH /me, 로그인·refresh 응답). 다른 사람에게 가는 UserDto에는 locale이 없다.
 * locale: UX-07 고른 화면 언어, null = 브라우저 언어를 따른다 (기본 'ko'). 바뀌면 본인 기기에 me.updated
 */
export const MeDto = UserDto.extend({ locale: UserLocale.nullable() });
export type MeDto = z.infer<typeof MeDto>;

/** me.updated 페이로드 (UX-07, audience = 본인). 다른 사람에게 보이지 않는 본인 설정만 싣는다 */
export const MeUpdatedPayload = z.object({ locale: UserLocale.nullable() });
export type MeUpdatedPayload = z.infer<typeof MeUpdatedPayload>;

/** PATCH /me (AUTH-06, UX-07 locale). null이면 지운다 (locale null = 브라우저 언어를 따른다) */
export const UpdateMeBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    displayName: z.string().trim().max(80).nullable(),
    title: z.string().trim().max(100).nullable(),
    timezone: z.string().min(1).max(64),
    locale: UserLocale.nullable(),
  })
  .partial();
export type UpdateMeBody = z.infer<typeof UpdateMeBody>;
