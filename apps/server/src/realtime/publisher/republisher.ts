import { sql } from 'drizzle-orm';
import type { Database } from '@weave/db';
import type { Redis } from 'ioredis';
import { serializeEvent, workspaceChannel, type RecordedEvent } from './publisher.js';

/** Worker: 커밋은 됐지만 PUBLISH가 빠진 이벤트를 다시 보낸다 (04 §7.4 보조 장치) */
export async function republishMissing(
  db: Database,
  redis: Redis,
  olderThanMs = 2_000,
): Promise<number> {
  const rows = (
    await db.execute<{
      workspace_id: string;
      seq: string;
      type: string;
      audience_kind: string;
      audience_id: string | null;
      payload: unknown;
      created_at: Date;
    }>(sql`
      SELECT workspace_id, seq, type, audience_kind, audience_id, payload, created_at FROM events
       WHERE published_at IS NULL AND created_at < now() - (${olderThanMs} || ' milliseconds')::interval
       ORDER BY workspace_id, seq LIMIT 500`)
  ).rows;
  if (rows.length === 0) return 0;
  const pipe = redis.pipeline();
  for (const r of rows) {
    const audience =
      r.audience_kind === 'channel'
        ? { kind: 'channel', channelId: r.audience_id }
        : r.audience_kind === 'user'
          ? { kind: 'user', userId: r.audience_id }
          : { kind: 'workspace' };
    const e = {
      wid: r.workspace_id,
      seq: Number(r.seq),
      type: r.type,
      audience,
      data: r.payload,
      createdAt: r.created_at,
    } as RecordedEvent;
    pipe.publish(workspaceChannel(e.wid), serializeEvent(e));
  }
  await pipe.exec();
  const keys = rows.map((r) => sql`(${r.workspace_id}::uuid, ${r.seq}::bigint)`);
  await db.execute(
    sql`UPDATE events SET published_at = now() WHERE (workspace_id, seq) IN (${sql.join(keys, sql`, `)})`,
  );
  return rows.length;
}
