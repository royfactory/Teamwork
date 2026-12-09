import {
  activities,
  channelMembers,
  channels,
  mentionInbox,
  messages,
  reactions,
  threadFollowers,
  users,
  workspaceMembers,
} from '@weave/db';
import type { ActivityKind, NotificationKind } from '@weave/shared';
import { and, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Tx } from '../common/db/tx.js';
import type { EventBuffer } from '../realtime/publisher/publisher.js';
import { readPresence } from '../realtime/presence/presence.js';
import {
  toActivityDto,
  unreadActivityCounts,
  type ActivityRow,
} from '../modules/activity/activity.repo.js';
import type { NotifyMessageJob } from '../modules/messages/message.writer.js';
import type { NotifyReactionJob } from '../modules/reactions/reactions.service.js';
import { deliverNotifications, type DeliverDeps, type NotificationTarget } from './deliver.js';
import type { JobHandler } from './runner.js';

// 알림 대상 계산 (04 §8.5). API 트랜잭션에 넣은 jobs 행을 Worker가 처리한다.
// M2 범위: mention_inbox(뱃지)와 activities(NOTI-02) 기록, read_state.updated / activity.created 발행.
// 푸시·이메일·DND(NOTI-04~06)는 M3에서 이 처리기 뒤에 붙인다.

const REACTION_GROUP_WINDOW = sql`interval '1 hour'`;

async function mentionCounts(tx: Tx, wid: string, channelId: string, userIds: string[]) {
  const rows = await tx
    .select({ userId: mentionInbox.userId, n: sql<number>`count(*)::int` })
    .from(mentionInbox)
    .where(
      and(
        eq(mentionInbox.workspaceId, wid),
        eq(mentionInbox.channelId, channelId),
        inArray(mentionInbox.userId, userIds),
      ),
    )
    .groupBy(mentionInbox.userId);
  return new Map(rows.map((r) => [r.userId, r.n]));
}

async function emitActivities(
  tx: Tx,
  events: EventBuffer,
  wid: string,
  rows: ActivityRow[],
  m: typeof messages.$inferSelect,
) {
  if (rows.length === 0) return;
  const counts = await unreadActivityCounts(
    tx,
    wid,
    rows.map((r) => r.userId),
  );
  for (const a of rows)
    events.emit(
      wid,
      'activity.created',
      { kind: 'user', userId: a.userId },
      { activity: toActivityDto(a, m), unreadCount: counts.get(a.userId) ?? 0 },
    );
}

/**
 * MSG-03 멘션 · DM · THR-04 팔로우 스레드 답글 → 받는 사람 계산.
 * - 대상은 그 대화방의 활성 멤버이면서 워크스페이스 활성 멤버. 보낸 사람은 뺀다. 멤버가 아닌 사람 멘션은 저장만 하고 알리지 않는다
 * - @channel = 멤버 전원, @here = 지금 온라인인 멤버(자리비움 제외, 03 §17)
 * - DM/그룹 DM은 모든 메시지를 받는 사람의 mention_inbox에 넣는다 (05 §3.5)
 * - 이미 읽은 위치보다 앞인 메시지(경쟁)는 mention_inbox에 넣지 않는다
 * - 음소거는 뱃지·Activity를 막지 않는다(멘션은 음소거를 뚫는다, CH-08). 푸시 억제는 M3
 */
export function notifyMessage(deps: DeliverDeps): JobHandler {
  const { redis } = deps;
  return async (tx, events, job) => {
    const p = job.payload as NotifyMessageJob;
    if (!job.workspaceId) return;
    const wid = job.workspaceId;
    const [m] = await tx
      .select()
      .from(messages)
      .where(and(eq(messages.workspaceId, wid), eq(messages.id, p.messageId)));
    if (!m || m.deletedAt || m.kind !== 'user' || !m.userId) return;
    const [ch] = await tx
      .select()
      .from(channels)
      .where(and(eq(channels.workspaceId, wid), eq(channels.id, m.channelId)));
    if (!ch) return;
    const members = await tx
      .select({
        userId: channelMembers.userId,
        lastReadSeq: channelMembers.lastReadSeq,
        notifyThreads: workspaceMembers.notifyThreads,
        channelNotify: channelMembers.notify,
        muted: channelMembers.muted,
        notifyDefault: workspaceMembers.notifyDefault,
        keywords: workspaceMembers.notifyKeywords,
        emailNotify: workspaceMembers.emailNotify,
      })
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
          eq(channelMembers.workspaceId, wid),
          eq(channelMembers.channelId, m.channelId),
          isNull(channelMembers.leftAt),
          ne(channelMembers.userId, m.userId),
        ),
      );
    const byUser = new Map(members.map((x) => [x.userId, x]));
    const isDm = ch.type === 'dm' || ch.type === 'group_dm';

    const activity = new Map<string, ActivityKind>();
    for (const uid of p.mentions.userIds) if (byUser.has(uid)) activity.set(uid, 'mention');
    const broadcast = new Set<string>();
    if (p.mentions.channel) for (const uid of byUser.keys()) broadcast.add(uid);
    else if (p.mentions.here) {
      const presence = await readPresence(redis, [...byUser.keys()]);
      for (const [uid, s] of presence) if (s.presence === 'online') broadcast.add(uid);
    }
    for (const uid of broadcast) if (!activity.has(uid)) activity.set(uid, 'channel_mention');

    // 뱃지(mention_inbox): 멘션 대상 + DM 상대(새 메시지일 때만)
    const inboxTargets = new Set(activity.keys());
    if (isDm && !p.edited) for (const uid of byUser.keys()) inboxTargets.add(uid);
    const counted = [...inboxTargets].filter(
      (uid) => m.threadRootId || byUser.get(uid)!.lastReadSeq < m.seq,
    );

    // THR-04 팔로우한 스레드의 새 답글 (설정이 "멘션만"이면 뺀다)
    if (m.threadRootId && !p.edited) {
      const followers = await tx
        .select({ userId: threadFollowers.userId })
        .from(threadFollowers)
        .where(
          and(
            eq(threadFollowers.workspaceId, wid),
            eq(threadFollowers.threadRootId, m.threadRootId),
            eq(threadFollowers.following, true),
          ),
        );
      for (const f of followers) {
        const mem = byUser.get(f.userId);
        if (mem && !activity.has(f.userId) && mem.notifyThreads !== 'mentions')
          activity.set(f.userId, 'thread_reply');
      }
    }

    if (counted.length > 0) {
      const inserted = await tx
        .insert(mentionInbox)
        .values(
          counted.map((userId) => ({
            userId,
            messageId: m.id,
            workspaceId: wid,
            channelId: m.channelId,
            seq: m.seq,
            threadRootId: m.threadRootId,
          })),
        )
        .onConflictDoNothing()
        .returning({ userId: mentionInbox.userId });
      const ids = inserted.map((r) => r.userId);
      if (ids.length > 0) {
        const counts = await mentionCounts(tx, wid, m.channelId, ids);
        for (const uid of ids)
          events.emit(
            wid,
            'read_state.updated',
            { kind: 'user', userId: uid },
            {
              channelId: m.channelId,
              lastReadSeq: byUser.get(uid)!.lastReadSeq,
              mentionCount: counts.get(uid) ?? 0,
            },
          );
      }
    }

    if (activity.size > 0) {
      const rows = await tx
        .insert(activities)
        .values(
          [...activity].map(([userId, kind]) => ({
            workspaceId: wid,
            userId,
            kind,
            messageId: m.id,
            channelId: m.channelId,
            threadRootId: m.threadRootId,
            actorId: m.userId,
            actorCount: 1,
            actorIds: [m.userId!],
          })),
        )
        .returning();
      await emitActivities(tx, events, wid, rows, m);
    }

    // NOTI-03/04 푸시 대상: 대화방별 설정(notify, 음소거)이 워크스페이스 기본값을 덮어쓴다
    const lower = m.contentText.toLowerCase();
    const targets: NotificationTarget[] = [];
    for (const [uid, mem] of byUser) {
      if (mem.muted) continue; // 음소거한 대화방은 멘션이어도 푸시하지 않는다 (뱃지는 위에서 쌓였다)
      const level = mem.channelNotify !== 'default' ? mem.channelNotify : mem.notifyDefault;
      if (level === 'none') continue;
      const act = activity.get(uid);
      const keyword = !p.edited && mem.keywords.some((k) => k && lower.includes(k.toLowerCase()));
      const visibleInChannel = !m.threadRootId || m.alsoSendToChannel;
      const kind: NotificationKind | null =
        isDm && !p.edited
          ? 'dm'
          : act === 'mention' || act === 'channel_mention'
            ? act
            : keyword
              ? 'keyword'
              : act === 'thread_reply'
                ? 'thread_reply'
                : !p.edited && level === 'all' && visibleInChannel
                  ? 'message'
                  : null;
      if (!kind) continue;
      targets.push({
        userId: uid,
        kind,
        email: mem.emailNotify && (kind === 'dm' || kind === 'mention'),
      });
    }
    if (targets.length > 0) {
      const [sender] = await tx
        .select({ name: users.name, displayName: users.displayName })
        .from(users)
        .where(eq(users.id, m.userId));
      const from = sender?.displayName ?? sender?.name ?? '';
      const where = isDm ? null : `#${ch.name ?? ''}`;
      await deliverNotifications(tx, events, deps, {
        wid,
        message: { ...m, userId: m.userId },
        title: (kind) =>
          !where
            ? from
            : kind === 'thread_reply'
              ? `${from} · ${where} 스레드`
              : `${from} · ${where}`,
        targets,
      });
    }
  };
}

/**
 * MSG-07 → NOTI-02 내 메시지에 달린 리액션. 같은 메시지·이모지에 1시간 안에 생긴 것은 한 항목으로 묶는다 (05 §3.5).
 * 묶음이 갱신되면 다시 안 읽음이 되고, 같은 id로 activity.created를 낸다
 */
export const notifyReaction: JobHandler = async (tx, events, job) => {
  const p = job.payload as NotifyReactionJob;
  if (!job.workspaceId) return;
  const wid = job.workspaceId;
  const [m] = await tx
    .select()
    .from(messages)
    .where(and(eq(messages.workspaceId, wid), eq(messages.id, p.messageId)));
  if (!m || m.deletedAt || !m.userId || m.userId === p.userId) return;
  // 그 사이 취소됐으면 알리지 않는다
  const [still] = await tx
    .select({ u: reactions.userId })
    .from(reactions)
    .where(
      and(
        eq(reactions.workspaceId, wid),
        eq(reactions.messageId, m.id),
        eq(reactions.emoji, p.emoji),
        eq(reactions.userId, p.userId),
      ),
    );
  if (!still) return;
  // 받는 사람(작성자)이 아직 그 대화방 멤버이고 워크스페이스 활성 멤버여야 한다
  const [recipient] = await tx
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
        eq(channelMembers.workspaceId, wid),
        eq(channelMembers.channelId, m.channelId),
        eq(channelMembers.userId, m.userId),
        isNull(channelMembers.leftAt),
      ),
    );
  if (!recipient) return;

  const [group] = await tx
    .select()
    .from(activities)
    .where(
      and(
        eq(activities.workspaceId, wid),
        eq(activities.userId, m.userId),
        eq(activities.messageId, m.id),
        eq(activities.kind, 'reaction'),
        eq(activities.emoji, p.emoji),
        gt(activities.createdAt, sql`now() - ${REACTION_GROUP_WINDOW}`),
      ),
    )
    .orderBy(sql`${activities.createdAt} DESC`)
    .limit(1)
    .for('update');
  let row: ActivityRow | undefined;
  if (group) {
    if (group.actorIds.includes(p.userId) || group.actorId === p.userId) return;
    [row] = await tx
      .update(activities)
      .set({
        actorId: p.userId,
        actorCount: sql`${activities.actorCount} + 1`,
        actorIds: sql`CASE WHEN cardinality(${activities.actorIds}) < 10 THEN array_append(${activities.actorIds}, ${p.userId}::uuid) ELSE ${activities.actorIds} END`,
        readAt: null,
      })
      .where(eq(activities.id, group.id))
      .returning();
  } else {
    [row] = await tx
      .insert(activities)
      .values({
        workspaceId: wid,
        userId: m.userId,
        kind: 'reaction',
        messageId: m.id,
        channelId: m.channelId,
        threadRootId: m.threadRootId,
        actorId: p.userId,
        actorCount: 1,
        actorIds: [p.userId],
        emoji: p.emoji,
      })
      .returning();
  }
  if (row) await emitActivities(tx, events, wid, [row], m);
};
