import { channelMembers, pushSubscriptions, workspaceMembers } from '@weave/db';
import type { PushProvider } from '@weave/providers';
import type { WebPushPayload } from '@weave/shared';
import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '@weave/db';
import type { ExternalJobHandler } from './runner.js';

/** notify.push 작업: 구독 하나에 한 건 */
export interface NotifyPushJob {
  subscriptionId: string;
  userId: string;
  payload: WebPushPayload;
}

/** 연속 실패가 이만큼이면 구독을 지운다 */
export const MAX_PUSH_FAILURES = 5;

/**
 * NOTI-04 Web Push 발송 (작업 트랜잭션 밖, 구독당 한 작업, 짧은 전체 시간 제한).
 * 보내기 직전에 받는 사람이 아직 그 대화방의 활성 멤버인지 다시 확인한다 (그 사이 내보내졌으면 보내지 않는다)
 */
export function sendPushJob(db: Database, push: PushProvider): ExternalJobHandler {
  return {
    external: true,
    async run(job) {
      const p = job.payload as NotifyPushJob;
      if (!job.workspaceId) return;
      const [member] = await db
        .select({ u: channelMembers.userId })
        .from(channelMembers)
        .innerJoin(
          workspaceMembers,
          and(
            eq(workspaceMembers.workspaceId, channelMembers.workspaceId),
            eq(workspaceMembers.userId, channelMembers.userId),
            eq(workspaceMembers.status, 'active'),
          ),
        )
        .where(
          and(
            eq(channelMembers.workspaceId, job.workspaceId),
            eq(channelMembers.channelId, p.payload.channelId),
            eq(channelMembers.userId, p.userId),
            isNull(channelMembers.leftAt),
          ),
        );
      if (!member) return;
      const [s] = await db
        .select()
        .from(pushSubscriptions)
        .where(
          and(eq(pushSubscriptions.id, p.subscriptionId), eq(pushSubscriptions.userId, p.userId)),
        );
      if (!s) return;
      const r = await push.send(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        p.payload,
      );
      if (r === 'gone' || (r === 'failed' && s.failureCount + 1 >= MAX_PUSH_FAILURES))
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
      else
        await db
          .update(pushSubscriptions)
          .set(
            r === 'ok'
              ? { failureCount: 0, lastUsedAt: new Date() }
              : { failureCount: s.failureCount + 1 },
          )
          .where(eq(pushSubscriptions.id, s.id));
    },
  };
}
