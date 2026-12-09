import { jobs, pushSubscriptions, users } from '@weave/db';
import { LIMITS, type NotificationKind, type NotificationPayload } from '@weave/shared';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { Tx } from '../common/db/tx.js';
import type { EventBuffer } from '../realtime/publisher/publisher.js';
import { liveConnectionEntries, type ConnPresence } from '../realtime/presence/presence.js';
import { userPrefs } from '../modules/notifications/notifications.controller.js';
import { dndActiveUntil } from '../modules/notifications/dnd.js';
import { scheduleOf } from '../modules/users/user.mapper.js';
import { genericNotificationText } from './notify-text.js';
import type { NotifyPushJob } from './push.js';

// 04 §8.5 3~5단계: 방해금지 → 보고 있는 대화방이면 생략 → 연결 한 곳(데스크톱 > 웹) 또는 Web Push → 이메일 예약

export interface DeliverDeps {
  redis: Redis;
}

export interface NotificationTarget {
  userId: string;
  kind: NotificationKind;
  /** NOTI-06 이메일 알림 대상인가 (DM·멘션이고 그 워크스페이스에서 켜 둠) */
  email: boolean;
}

const EMAIL_DELAY_MS = 15 * 60_000;

const RANK: Record<ConnPresence['state'], number> = { active: 0, idle: 1, hidden: 2 };

/** 알림을 띄울 연결: OS 알림 권한이 있는 연결 중 데스크톱 > 웹, 활동 상태, 최근 활동 순 */
export function pickConnection(entries: Array<{ connId: string; entry: ConnPresence }>) {
  return entries
    .filter((e) => e.entry.notifyPermission === 'granted')
    .sort(
      (a, b) =>
        Number(b.entry.clientType === 'desktop') - Number(a.entry.clientType === 'desktop') ||
        RANK[a.entry.state] - RANK[b.entry.state] ||
        b.entry.lastActiveAt - a.entry.lastActiveAt,
    )[0];
}

export const preview = (text: string) => {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  return chars.length > LIMITS.notificationPreviewMaxLength
    ? `${chars.slice(0, LIMITS.notificationPreviewMaxLength - 1).join('')}…`
    : chars.join('');
};

export async function deliverNotifications(
  tx: Tx,
  events: EventBuffer,
  deps: DeliverDeps,
  input: {
    wid: string;
    message: {
      id: string;
      channelId: string;
      threadRootId: string | null;
      userId: string;
      contentText: string;
      createdAt: Date;
    };
    title: (kind: NotificationKind) => string;
    targets: NotificationTarget[];
  },
) {
  if (input.targets.length === 0) return;
  const now = new Date();
  const rows = await tx
    .select()
    .from(users)
    .where(
      inArray(
        users.id,
        input.targets.map((t) => t.userId),
      ),
    );
  const byId = new Map(rows.map((u) => [u.id, u]));
  for (const t of input.targets) {
    const u = byId.get(t.userId);
    if (!u) continue;
    // NOTI-06 이메일은 방해금지·포커스와 무관하게 예약해 둔다 (15분 뒤에도 안 읽었을 때만 보낸다)
    if (t.email) await scheduleEmail(tx, events, input.wid, u.id, now);
    // NOTI-05 방해금지 중이면 푸시·소리 없이 끝 (뱃지·Activity는 이미 쌓였다). 끝난 뒤 몰아서 보내지 않는다
    if (dndActiveUntil(now, u.dndUntil, scheduleOf(u), u.timezone)) continue;
    const conns = await liveConnectionEntries(deps.redis, u.id, now.getTime());
    // NOTI-04 그 대화방을 보고 있고 포커스가 있으면 띄우지 않는다
    if (
      conns.some(
        (c) =>
          c.entry.state === 'active' &&
          c.entry.focusWid === input.wid &&
          c.entry.focusChannelId === input.message.channelId,
      )
    )
      continue;
    const prefs = userPrefs(u.preferences);
    const payload: NotificationPayload = {
      wid: input.wid,
      channelId: input.message.channelId,
      messageId: input.message.id,
      threadRootId: input.message.threadRootId,
      kind: t.kind,
      senderId: input.message.userId,
      title: input.title(t.kind).slice(0, 200),
      body: prefs.notifyShowPreview ? preview(input.message.contentText) || null : null,
      sound: prefs.notifySound,
      tag: `m:${input.message.id}`,
      createdAt: input.message.createdAt.toISOString(),
    };
    const target = pickConnection(conns);
    if (target) {
      await deps.redis.publish(
        `user:${u.id}`,
        JSON.stringify({ type: 'notify', connId: target.connId, payload }),
      );
      continue;
    }
    await queuePush(tx, events, input.wid, u, payload);
  }
}

/**
 * Web Push: 구독마다 notify.push 작업 하나 (트랜잭션 밖에서 보낸다, 04 §8.5).
 * 서비스 워커는 body를 그대로 띄우므로 항상 채운다: 미리보기를 숨겼거나 본문이 없으면 받는 사람 로케일의 일반 문구
 */
async function queuePush(
  tx: Tx,
  events: EventBuffer,
  wid: string,
  u: { id: string; locale: string | null },
  payload: NotificationPayload,
) {
  const subs = await tx
    .select({ id: pushSubscriptions.id })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, u.id));
  const body = payload.body ?? genericNotificationText(payload.kind, u.locale);
  for (const s of subs)
    events.job(wid, 'notify.push', {
      subscriptionId: s.id,
      userId: u.id,
      payload: { ...payload, body, v: 1 },
    } satisfies NotifyPushJob);
}

/** NOTI-06 15분 뒤 확인 작업 (사용자·워크스페이스당 대기 중인 것은 하나만) */
async function scheduleEmail(tx: Tx, events: EventBuffer, wid: string, uid: string, now: Date) {
  const [pending] = await tx
    .select({ id: jobs.id })
    .from(jobs)
    .where(
      and(
        eq(jobs.workspaceId, wid),
        eq(jobs.kind, 'notify.email'),
        isNull(jobs.deadAt),
        sql`${jobs.payload}->>'userId' = ${uid}`,
      ),
    )
    .limit(1);
  if (
    pending ||
    events.jobs.some(
      (j) =>
        j.kind === 'notify.email' &&
        j.wid === wid &&
        (j.payload as { userId?: string }).userId === uid,
    )
  )
    return;
  events.job(
    wid,
    'notify.email',
    { userId: uid },
    { runAt: new Date(now.getTime() + EMAIL_DELAY_MS) },
  );
}
