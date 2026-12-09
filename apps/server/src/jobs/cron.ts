import { activities, files, users, type Database } from '@weave/db';
import type { StorageProvider } from '@weave/providers';
import { TIMINGS } from '@weave/shared';
import type { Redis } from 'ioredis';
import { fileKeys, uploadKeyOf } from '../modules/files/file.repo.js';
import { dndActiveUntil } from '../modules/notifications/dnd.js';
import { scheduleOf } from '../modules/users/user.mapper.js';
import { and, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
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

/**
 * NOTI-05 방해금지 시작·끝(스케줄, 수동 만료)을 같은 워크스페이스 멤버에게 알린다 (1분마다).
 * 마지막으로 알린 값(Redis dnd:last:{uid})과 다를 때만 user.updated를 낸다
 */
export async function announceDndTransitions(
  publisher: Publisher,
  db: Database,
  redis: Redis,
): Promise<number> {
  const rows = await db
    .select()
    .from(users)
    .where(or(isNotNull(users.dndSchedule), gt(users.dndUntil, sql`now() - interval '2 minutes'`)))
    .limit(10_000);
  if (rows.length === 0) return 0;
  const now = new Date();
  const lasts = await redis.mget(rows.map((u) => `dnd:last:${u.id}`));
  const changed = rows.filter(
    (u, i) =>
      (dndActiveUntil(now, u.dndUntil, scheduleOf(u), u.timezone)?.toISOString() ?? '') !==
      (lasts[i] ?? ''),
  );
  if (changed.length === 0) return 0;
  await publisher.run(async (tx, events) => {
    for (const u of changed) await emitUserUpdated(tx, events, u);
  });
  const pipe = redis.pipeline();
  for (const u of changed)
    pipe.set(
      `dnd:last:${u.id}`,
      dndActiveUntil(now, u.dndUntil, scheduleOf(u), u.timezone)?.toISOString() ?? '',
      'EX',
      7 * 24 * 3600,
    );
  await pipe.exec();
  return changed.length;
}

/**
 * FILE-01/05 스토리지 정리 (1시간마다): 24시간 안에 메시지에 붙지 않은 업로드를 지움 표시하고,
 * 지운 지 24시간이 지난 파일은 스토리지(원본·썸네일)와 행을 지운다
 */
export async function cleanupFiles(db: Database, storage: StorageProvider): Promise<number> {
  await db
    .update(files)
    .set({ deletedAt: new Date() })
    .where(
      and(
        isNull(files.messageId),
        isNull(files.deletedAt),
        lt(
          files.createdAt,
          sql`now() - make_interval(secs => ${TIMINGS.unattachedFileTtlMs / 1000})`,
        ),
        // 아바타 원본은 처리 중이 아니면 바로 지움 표시되므로 여기서는 오래된 대기 업로드만
        or(eq(files.purpose, 'attachment'), eq(files.status, 'pending')),
      ),
    );
  // 완료한 뒤에도 업로드 URL은 만료(15분)까지 살아 있으므로, 그 사이 다시 올린 업로드 키를 지운다
  const recent = await db
    .select()
    .from(files)
    .where(
      and(
        gt(files.createdAt, sql`now() - interval '3 hours'`),
        lt(
          files.createdAt,
          sql`now() - make_interval(secs => ${TIMINGS.uploadUrlTtlMs / 1000 + 60})`,
        ),
        inArray(files.status, ['processing', 'ready', 'failed']),
      ),
    )
    .limit(5000);
  if (recent.length) await storage.delete(recent.map(uploadKeyOf));
  const gone = await db
    .select()
    .from(files)
    .where(
      lt(files.deletedAt, sql`now() - make_interval(secs => ${TIMINGS.deletedFileGraceMs / 1000})`),
    )
    .limit(500);
  if (gone.length === 0) return 0;
  await storage.delete(gone.flatMap(fileKeys));
  await db.delete(files).where(
    inArray(
      files.id,
      gone.map((f) => f.id),
    ),
  );
  return gone.length;
}
