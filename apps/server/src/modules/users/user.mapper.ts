import type { users } from '@weave/db';
import { DndSchedule, UserLocale, type MeDto, type UserDto } from '@weave/shared';
import { dndActiveUntil } from '../notifications/dnd.js';
import { avatarUrls } from './avatar-url.js';

type UserRow = typeof users.$inferSelect;

export const scheduleOf = (u: Pick<UserRow, 'dndSchedule'>) =>
  DndSchedule.safeParse(u.dndSchedule).data ?? null;

export function toUserDto(u: UserRow, now = new Date()): UserDto {
  const avatars = avatarUrls(u);
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    displayName: u.displayName,
    title: u.title,
    timezone: u.timezone,
    avatarUrl: avatars?.s192 ?? null,
    avatarUrls: avatars,
    statusEmoji: u.statusEmoji,
    statusText: u.statusText,
    statusExpiresAt: u.statusExpiresAt?.toISOString() ?? null,
    dndUntil: dndActiveUntil(now, u.dndUntil, scheduleOf(u), u.timezone)?.toISOString() ?? null,
  };
}
/** 본인 전용. locale(UX-07)은 여기에만 싣는다 — toUserDto(다른 사람에게 가는 값)에 넣지 않는다 */
export const toMeDto = (u: UserRow): MeDto => ({
  ...toUserDto(u),
  // CHECK(users_locale)가 막지만, 모르는 값이면 브라우저 따르기로 본다
  locale: UserLocale.nullable().catch(null).parse(u.locale),
});
