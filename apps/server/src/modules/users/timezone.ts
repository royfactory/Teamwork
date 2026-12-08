import { users, workspaceMembers } from '@weave/db';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { Tx } from '../../common/db/tx.js';
import type { EventBuffer } from '../../realtime/publisher/publisher.js';
import { toUserDto } from './user.mapper.js';

/** IANA 시간대 이름인지 (런타임 Intl 기준) */
export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** 사용자가 PATCH /me로 시간대를 직접 고른 적이 있는가 (users.preferences.timezoneManual) */
export const TIMEZONE_MANUAL_KEY = 'timezoneManual';

/** 프로필 변경을 같은 워크스페이스 멤버에게 알린다 (AUTH-06, user.updated) */
export async function emitUserUpdated(
  tx: Tx,
  events: EventBuffer,
  u: typeof users.$inferSelect,
): Promise<void> {
  const memberships = await tx
    .select({ wid: workspaceMembers.workspaceId })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.userId, u.id), eq(workspaceMembers.status, 'active')));
  for (const m of memberships)
    events.emit(m.wid, 'user.updated', { kind: 'workspace' }, { user: toUserDto(u) });
}

/**
 * AUTH-06 시간대 기본값 = 브라우저 시간대. 로그인할 때 받은 값으로 갱신하되,
 * 사용자가 직접 고른 적이 있으면 덮어쓰지 않는다. 바뀌었으면 갱신된 행, 아니면 undefined
 */
export async function applyBrowserTimezone(
  tx: Tx,
  events: EventBuffer,
  userId: string,
  timezone: string,
): Promise<typeof users.$inferSelect | undefined> {
  if (!isValidTimezone(timezone)) return undefined;
  const [u] = await tx
    .update(users)
    .set({ timezone, updatedAt: new Date() })
    .where(
      and(
        eq(users.id, userId),
        ne(users.timezone, timezone),
        sql`COALESCE((${users.preferences} ->> ${TIMEZONE_MANUAL_KEY})::boolean, false) = false`,
      ),
    )
    .returning();
  if (u) await emitUserUpdated(tx, events, u);
  return u;
}
