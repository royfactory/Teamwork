import { users, workspaceMembers } from '@weave/db';
import { UserLocale } from '@weave/shared';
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

/** 활성 멤버인 워크스페이스 ID 목록 (사용자 단위 변경을 워크스페이스별 이벤트로 낼 때) */
async function activeWorkspaceIds(tx: Tx, userId: string): Promise<string[]> {
  const rows = await tx
    .select({ wid: workspaceMembers.workspaceId })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.userId, userId), eq(workspaceMembers.status, 'active')));
  return rows.map((r) => r.wid);
}

/** 프로필 변경을 같은 워크스페이스 멤버에게 알린다 (AUTH-06, user.updated) */
export async function emitUserUpdated(
  tx: Tx,
  events: EventBuffer,
  u: typeof users.$inferSelect,
): Promise<void> {
  for (const wid of await activeWorkspaceIds(tx, u.id))
    events.emit(wid, 'user.updated', { kind: 'workspace' }, { user: toUserDto(u) });
}

/**
 * 본인만 보는 설정(UX-07 locale) 변경을 본인의 다른 기기에 알린다 (me.updated, audience = 본인).
 * 이벤트는 워크스페이스 단위라 활성 멤버인 워크스페이스마다 하나씩 낸다 (같은 값이라 클라이언트는 덮어쓰기만 한다)
 */
export async function emitMeUpdated(
  tx: Tx,
  events: EventBuffer,
  u: Pick<typeof users.$inferSelect, 'id' | 'locale'>,
): Promise<void> {
  const locale = UserLocale.nullable().catch(null).parse(u.locale);
  for (const wid of await activeWorkspaceIds(tx, u.id))
    events.emit(wid, 'me.updated', { kind: 'user', userId: u.id }, { locale });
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
