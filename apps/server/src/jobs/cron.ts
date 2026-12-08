import { activities, users, type Database } from '@weave/db';
import { and, isNotNull, lt, sql } from 'drizzle-orm';
import type { Publisher } from '../realtime/publisher/publisher.js';
import { emitUserUpdated } from '../modules/users/timezone.js';

/** PRES-03 만료된 상태 메시지를 지우고 같은 워크스페이스 멤버에게 알린다 (1분마다) */
export async function expireStatuses(publisher: Publisher): Promise<number> {
  const { result } = await publisher.run(async (tx, events) => {
    const rows = await tx
      .update(users)
      .set({ statusEmoji: null, statusText: null, statusExpiresAt: null, updatedAt: new Date() })
      .where(and(isNotNull(users.statusExpiresAt), lt(users.statusExpiresAt, sql`now()`)))
      .returning();
    for (const u of rows) await emitUserUpdated(tx, events, u);
    return rows.length;
  });
  return result;
}

/** NOTI-02 90일이 지난 Activity 삭제 (05 §3.5) */
export async function cleanupActivities(db: Database): Promise<number> {
  const rows = await db
    .delete(activities)
    .where(lt(activities.createdAt, sql`now() - interval '90 days'`))
    .returning({ id: activities.id });
  return rows.length;
}
