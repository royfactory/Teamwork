import type { users } from '@weave/db';
import type { MeDto, UserDto } from '@weave/shared';

type UserRow = typeof users.$inferSelect;

export function toUserDto(u: UserRow): UserDto {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    displayName: u.displayName,
    title: u.title,
    timezone: u.timezone,
    avatarUrl: null, // 아바타 업로드는 FILE 작업 때 (AUTH-06)
    statusEmoji: u.statusEmoji,
    statusText: u.statusText,
    statusExpiresAt: u.statusExpiresAt?.toISOString() ?? null,
  };
}
export const toMeDto = (u: UserRow): MeDto => ({ ...toUserDto(u), locale: u.locale });
