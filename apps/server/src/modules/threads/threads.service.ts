import { Inject, Injectable } from '@nestjs/common';
import { channelMembers, mentionInbox, messages, threadFollowers, type Database } from '@weave/db';
import {
  LIMITS,
  type ListRepliesResponse,
  type ListThreadsResponse,
  type ThreadFollowDto,
  type ThreadReadStateDto,
} from '@weave/shared';
import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, sql, type SQL } from 'drizzle-orm';
import type { Actor } from '../../common/auth/context.js';
import { UUID } from '../../common/auth/workspace.guard.js';
import type { DbOrTx, Tx } from '../../common/db/tx.js';
import { DomainError, notFound } from '../../common/errors/domain-error.js';
import { DB } from '../../common/infra/tokens.js';
import { Publisher, type EventBuffer } from '../../realtime/publisher/publisher.js';
import { requireReadable } from '../channels/channel.repo.js';
import { toMessageDto, type MessageRow } from '../messages/message.mapper.js';
import { withMessageExtras } from '../reactions/reaction.repo.js';

/** 커서 = "{last_reply_at 원문(마이크로초) 또는 빈 값}|{rootId}" (JS Date는 밀리초라 경계가 어긋난다) */
const encodeCursor = (at: string | null, id: string) =>
  Buffer.from(`${at ?? ''}|${id}`).toString('base64url');
function decodeCursor(c: string): { at: string | null; id: string } | null {
  const [at, id] = Buffer.from(c, 'base64url').toString().split('|');
  if (!id || !UUID.test(id)) return null;
  if (at && Number.isNaN(Date.parse(at))) return null;
  return { at: at || null, id };
}

/** THR-05 내가 팔로우하고 접근할 수 있는(대화방 멤버인) 스레드 중 안 읽은 답글이 있는 것 */
export async function unreadThreadCount(db: DbOrTx, wid: string, uid: string): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(threadFollowers)
    .innerJoin(
      messages,
      and(eq(messages.id, threadFollowers.threadRootId), eq(messages.workspaceId, wid)),
    )
    .innerJoin(
      channelMembers,
      and(
        eq(channelMembers.workspaceId, wid),
        eq(channelMembers.channelId, messages.channelId),
        eq(channelMembers.userId, uid),
        isNull(channelMembers.leftAt),
      ),
    )
    .where(
      and(
        eq(threadFollowers.workspaceId, wid),
        eq(threadFollowers.userId, uid),
        eq(threadFollowers.following, true),
        sql`COALESCE(${messages.lastReplySeq}, 0) > ${threadFollowers.lastReadReplySeq}`,
      ),
    );
  return r?.n ?? 0;
}

@Injectable()
export class ThreadsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(Publisher) private readonly publisher: Publisher,
  ) {}

  /** 루트 메시지를 읽을 수 있는지 확인한다 (대화방 권한 그대로, 없으면 404) */
  private async loadRoot(actor: Actor, rootId: string, db: DbOrTx = this.db) {
    if (!UUID.test(rootId)) throw notFound();
    const [root] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.workspaceId, actor.workspaceId), eq(messages.id, rootId)));
    if (!root || root.threadRootId || root.kind !== 'user') throw notFound();
    const { member } = await requireReadable(db, actor.workspaceId, root.channelId, actor.userId);
    return { root, member };
  }

  private async follow(
    actor: Actor,
    rootId: string,
    db: DbOrTx = this.db,
  ): Promise<ThreadFollowDto> {
    const [f] = await db
      .select()
      .from(threadFollowers)
      .where(
        and(
          eq(threadFollowers.workspaceId, actor.workspaceId),
          eq(threadFollowers.threadRootId, rootId),
          eq(threadFollowers.userId, actor.userId),
        ),
      );
    return { rootId, following: f?.following ?? false, lastReadReplySeq: f?.lastReadReplySeq ?? 0 };
  }

  /** THR-01 답글 목록. 기본은 처음부터, after로 이어 받고 before로 위쪽을 받는다. 지운 답글은 빠진다 */
  async replies(
    actor: Actor,
    rootId: string,
    q: { after?: number | undefined; before?: number | undefined; limit: number },
  ): Promise<ListRepliesResponse> {
    const { root } = await this.loadRoot(actor, rootId);
    const base = and(
      eq(messages.workspaceId, actor.workspaceId),
      eq(messages.threadRootId, root.id),
      isNull(messages.deletedAt),
    );
    const page = async (cond: SQL | undefined, dir: 'asc' | 'desc', n: number) => {
      const rows = await this.db
        .select()
        .from(messages)
        .where(and(base, cond))
        .orderBy(dir === 'asc' ? asc(messages.seq) : desc(messages.seq))
        .limit(n + 1);
      return { rows: rows.slice(0, n), more: rows.length > n };
    };
    let rows: MessageRow[];
    let hasMoreBefore: boolean;
    let hasMoreAfter: boolean;
    if (q.before !== undefined) {
      const p = await page(lt(messages.seq, q.before), 'desc', q.limit);
      rows = p.rows.reverse();
      hasMoreBefore = p.more;
      hasMoreAfter = true;
    } else {
      const after = q.after ?? 0;
      const p = await page(gt(messages.seq, after), 'asc', q.limit);
      rows = p.rows;
      hasMoreAfter = p.more;
      hasMoreBefore = after > 0 && (await page(lte(messages.seq, after), 'desc', 0)).more;
    }
    const [rootDto, ...replyDtos] = await withMessageExtras(
      this.db,
      actor.workspaceId,
      [root, ...rows].map(toMessageDto),
      actor.userId,
    );
    return {
      root: rootDto!,
      replies: replyDtos,
      hasMoreBefore,
      hasMoreAfter,
      follow: await this.follow(actor, root.id),
    };
  }

  /** THR-04 직접 팔로우 / 해제. 해제한 행(following=false)은 남겨서 다시 자동 팔로우되지 않게 한다 */
  async setFollow(actor: Actor, rootId: string, following: boolean): Promise<ThreadFollowDto> {
    const { root, member } = await this.loadRoot(actor, rootId);
    if (!member)
      throw new DomainError('FORBIDDEN', '채널에 참여해야 스레드를 팔로우할 수 있습니다');
    const { result } = await this.publisher.run(async (tx, events) => {
      const before = await this.follow(actor, root.id, tx);
      await tx
        .insert(threadFollowers)
        .values({
          threadRootId: root.id,
          userId: actor.userId,
          workspaceId: actor.workspaceId,
          following,
          // 지금 팔로우하면 지금까지의 답글은 읽은 것으로 본다 (팔로우 즉시 안 읽음이 생기지 않게)
          lastReadReplySeq: root.lastReplySeq ?? 0,
          lastReplyAt: root.lastReplyAt,
        })
        .onConflictDoUpdate({
          target: [threadFollowers.threadRootId, threadFollowers.userId],
          set: { following, updatedAt: new Date() },
        });
      const after = await this.follow(actor, root.id, tx);
      if (after.following !== before.following)
        events.emit(
          actor.workspaceId,
          'thread_follow.updated',
          { kind: 'user', userId: actor.userId },
          after,
        );
      return after;
    });
    return result;
  }

  /** THR-05 팔로우한 스레드, 마지막 답글 최신순. 나간 대화방의 스레드는 빠진다 */
  async list(
    actor: Actor,
    q: { cursor?: string | undefined; limit: number },
  ): Promise<ListThreadsResponse> {
    const wid = actor.workspaceId;
    const cur = q.cursor ? decodeCursor(q.cursor) : null;
    if (q.cursor && !cur) throw new DomainError('VALIDATION_FAILED', '커서가 올바르지 않습니다');
    const order = sql`COALESCE(${threadFollowers.lastReplyAt}, '-infinity'::timestamptz)`;
    const rows = await this.db
      .select({
        f: threadFollowers,
        root: messages,
        at: sql<string | null>`${threadFollowers.lastReplyAt}::text`,
      })
      .from(threadFollowers)
      .innerJoin(
        messages,
        and(eq(messages.id, threadFollowers.threadRootId), eq(messages.workspaceId, wid)),
      )
      .innerJoin(
        channelMembers,
        and(
          eq(channelMembers.workspaceId, wid),
          eq(channelMembers.channelId, messages.channelId),
          eq(channelMembers.userId, actor.userId),
          isNull(channelMembers.leftAt),
        ),
      )
      .where(
        and(
          eq(threadFollowers.workspaceId, wid),
          eq(threadFollowers.userId, actor.userId),
          eq(threadFollowers.following, true),
          cur
            ? sql`(${order}, ${threadFollowers.threadRootId}) < (COALESCE(${cur.at}::timestamptz, '-infinity'::timestamptz), ${cur.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(order), desc(threadFollowers.threadRootId))
      .limit(q.limit + 1);
    const pageRows = rows.slice(0, q.limit);
    const rootIds = pageRows.map((r) => r.root.id);
    // 스레드마다 최근 답글 3개 (쿼리 한 번)
    const latest = rootIds.length
      ? (
          await this.db.execute<{ id: string }>(sql`
            SELECT id FROM (
              SELECT id, row_number() OVER (PARTITION BY thread_root_id ORDER BY seq DESC) AS rn
                FROM messages
               WHERE workspace_id = ${wid} AND deleted_at IS NULL
                 AND thread_root_id IN (${sql.join(
                   rootIds.map((id) => sql`${id}::uuid`),
                   sql`, `,
                 )})
            ) t WHERE rn <= ${LIMITS.threadListPreviewReplies}`)
        ).rows.map((r) => r.id)
      : [];
    const replyRows = latest.length
      ? await this.db
          .select()
          .from(messages)
          .where(and(eq(messages.workspaceId, wid), inArray(messages.id, latest)))
          .orderBy(asc(messages.seq))
      : [];
    const dtos = await withMessageExtras(
      this.db,
      wid,
      [...pageRows.map((r) => r.root), ...replyRows].map(toMessageDto),
      actor.userId,
    );
    const byId = new Map(dtos.map((d) => [d.id, d]));
    const last = pageRows.at(-1);
    return {
      threads: pageRows.map((r) => ({
        root: byId.get(r.root.id)!,
        channelId: r.root.channelId,
        lastReadReplySeq: r.f.lastReadReplySeq,
        hasUnread: (r.root.lastReplySeq ?? 0) > r.f.lastReadReplySeq,
        latestReplies: replyRows
          .filter((m) => m.threadRootId === r.root.id)
          .map((m) => byId.get(m.id)!),
      })),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.at, last.root.id) : null,
      unreadCount: await unreadThreadCount(this.db, wid, actor.userId),
    };
  }

  /**
   * THR-05 스레드 읽음 (앞으로만). 팔로우 행이 없으면 저장하지 않는다(해제 행을 만들면 자동 팔로우가 막히므로).
   * 그 스레드의 멘션도 지우고, 지웠으면 대화방 멘션 수를 read_state.updated로 알린다
   */
  async markRead(actor: Actor, rootId: string, seq: number): Promise<ThreadReadStateDto> {
    const { root } = await this.loadRoot(actor, rootId);
    const target = Math.min(seq, root.lastReplySeq ?? 0);
    const wid = actor.workspaceId;
    const { result } = await this.publisher.run(async (tx, events) => {
      const [updated] = await tx
        .update(threadFollowers)
        .set({ lastReadReplySeq: target, updatedAt: new Date() })
        .where(
          and(
            eq(threadFollowers.workspaceId, wid),
            eq(threadFollowers.threadRootId, root.id),
            eq(threadFollowers.userId, actor.userId),
            lt(threadFollowers.lastReadReplySeq, target),
          ),
        )
        .returning({ lastReadReplySeq: threadFollowers.lastReadReplySeq });
      const current = updated ?? (await this.follow(actor, root.id, tx));
      await this.clearThreadMentions(tx, events, actor, root, target);
      const state: ThreadReadStateDto = {
        rootId: root.id,
        channelId: root.channelId,
        lastReadReplySeq: Math.max(current.lastReadReplySeq, 0),
        unreadThreadCount: await unreadThreadCount(tx, wid, actor.userId),
      };
      if (updated)
        events.emit(wid, 'thread_read.updated', { kind: 'user', userId: actor.userId }, state);
      return state;
    });
    return result;
  }

  private async clearThreadMentions(
    tx: Tx,
    events: EventBuffer,
    actor: Actor,
    root: MessageRow,
    upTo: number,
  ) {
    const wid = actor.workspaceId;
    const gone = await tx
      .delete(mentionInbox)
      .where(
        and(
          eq(mentionInbox.workspaceId, wid),
          eq(mentionInbox.userId, actor.userId),
          eq(mentionInbox.threadRootId, root.id),
          lte(mentionInbox.seq, upTo),
        ),
      )
      .returning({ seq: mentionInbox.seq });
    if (gone.length === 0) return;
    const [mem] = await tx
      .select({ lastReadSeq: channelMembers.lastReadSeq })
      .from(channelMembers)
      .where(
        and(
          eq(channelMembers.workspaceId, wid),
          eq(channelMembers.channelId, root.channelId),
          eq(channelMembers.userId, actor.userId),
        ),
      );
    const [{ n }] = (await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(mentionInbox)
      .where(
        and(
          eq(mentionInbox.workspaceId, wid),
          eq(mentionInbox.userId, actor.userId),
          eq(mentionInbox.channelId, root.channelId),
        ),
      )) as [{ n: number }];
    events.emit(
      wid,
      'read_state.updated',
      { kind: 'user', userId: actor.userId },
      { channelId: root.channelId, lastReadSeq: mem?.lastReadSeq ?? 0, mentionCount: n },
    );
  }
}
