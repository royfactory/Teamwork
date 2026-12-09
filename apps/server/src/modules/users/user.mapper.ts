import type { users } from '@weave/db';
import { DndSchedule, type MeDto, type UserDto } from '@weave/shared';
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
export const toMeDto = (u: UserRow): MeDto => ({ ...toUserDto(u), locale: u.locale });
