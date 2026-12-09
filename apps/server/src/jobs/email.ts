import {
  channelMembers,
  channels,
  mentionInbox,
  messages,
  users,
  workspaceMembers,
  workspaces,
} from '@weave/db';
import type { MailProvider } from '@weave/providers';
import { TIMINGS } from '@weave/shared';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { unsubscribeToken } from '../modules/notifications/unsubscribe.js';
import { userPrefs } from '../modules/notifications/notifications.controller.js';
import { defang } from './mail.js';
import { preview } from './deliver.js';
import type { JobHandler } from './runner.js';

/**
 * NOTI-06 이메일 알림: DM·멘션을 받고 15분이 지나도 아직 안 읽었으면(mention_inbox에 남아 있으면) 보낸다.
 * 같은 사람에게는 1시간에 1통 — 그 안이면 다음 가능 시각으로 다시 예약하고, 그 사이 쌓인 것은 한 통에 묶는다
 */
export function notifyEmail(
  mail: MailProvider,
  o: { webOrigin: string; unsubscribeSecret: string },
): JobHandler {
  return async (tx, events, job) => {
    if (!job.workspaceId) return;
    const wid = job.workspaceId;
    const uid = (job.payload as { userId: string }).userId;
    const [m] = await tx
      .select()
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, wid), eq(workspaceMembers.userId, uid)))
      .for('update');
    if (!m || m.status !== 'active' || !m.emailNotify) return;
    const last = m.lastEmailNotifiedAt;
    if (last && Date.now() - last.getTime() < TIMINGS.emailNotifyIntervalMs) {
      events.job(
        wid,
        'notify.email',
        { userId: uid },
        { runAt: new Date(last.getTime() + TIMINGS.emailNotifyIntervalMs) },
      );
      return;
    }
    const items = await tx
      .select({
        text: messages.contentText,
        channelName: channels.name,
        channelType: channels.type,
        sender: sql<string>`COALESCE(${users.displayName}, ${users.name})`,
        at: mentionInbox.createdAt,
      })
      .from(mentionInbox)
      .innerJoin(
        messages,
        and(eq(messages.id, mentionInbox.messageId), sql`${messages.deletedAt} IS NULL`),
      )
      .innerJoin(
        channels,
        and(eq(channels.id, mentionInbox.channelId), eq(channels.workspaceId, wid)),
      )
      // ADM-03 보내는 시점에도 그 대화방의 활성 멤버여야 한다 (그 사이 내보내졌거나 나간 대화방의 본문은 보내지 않는다)
      .innerJoin(
        channelMembers,
        and(
          eq(channelMembers.workspaceId, wid),
          eq(channelMembers.channelId, mentionInbox.channelId),
          eq(channelMembers.userId, uid),
          isNull(channelMembers.leftAt),
        ),
      )
      .innerJoin(users, eq(users.id, messages.userId))
      .where(
        and(
          eq(mentionInbox.workspaceId, wid),
          eq(mentionInbox.userId, uid),
          last ? gt(mentionInbox.createdAt, last) : undefined,
          sql`${mentionInbox.createdAt} <= now() - interval '15 minutes' + interval '5 seconds'`,
        ),
      )
      .orderBy(asc(mentionInbox.createdAt))
      .limit(20);
    if (items.length === 0) return;
    const [u] = await tx.select().from(users).where(eq(users.id, uid));
    const [w] = await tx
      .select({ name: workspaces.name })
      .from(workspaces)
      .where(eq(workspaces.id, wid));
    if (!u || !w) return;
    const show = userPrefs(u.preferences).notifyShowPreview;
    const lines = items.map((i) => {
      const where =
        i.channelType === 'public' || i.channelType === 'private'
          ? `#${defang(i.channelName ?? '', 40)}`
          : 'DM';
      return `- ${defang(i.sender, 40)} (${where})${show ? `: ${defang(preview(i.text), 100)}` : ''}`;
    });
    const origin = o.webOrigin.replace(/\/$/, '');
    await mail.send({
      to: u.email,
      subject: `[세아위브] 읽지 않은 메시지 ${items.length}개`,
      text: [
        `세아위브 "${defang(w.name, 50)}" 워크스페이스에 읽지 않은 메시지가 있습니다.`,
        '',
        ...lines,
        '',
        `바로 가기: ${origin}/`,
        '',
        `이 워크스페이스의 이메일 알림 받지 않기: ${origin}/unsubscribe/${unsubscribeToken(o.unsubscribeSecret, uid, wid)}`,
      ].join('\n'),
    });
    await tx
      .update(workspaceMembers)
      .set({ lastEmailNotifiedAt: new Date() })
      .where(and(eq(workspaceMembers.workspaceId, wid), eq(workspaceMembers.userId, uid)));
  };
}
