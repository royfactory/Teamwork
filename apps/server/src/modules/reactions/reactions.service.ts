import { Inject, Injectable } from '@nestjs/common';
import { messages, reactions, type Database } from '@weave/db';
import { LIMITS, type ReactionResultDto, type ReactionUsersResponse } from '@weave/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Actor } from '../../common/auth/context.js';
import { UUID } from '../../common/auth/workspace.guard.js';
import type { Tx } from '../../common/db/tx.js';
import { DomainError, notFound } from '../../common/errors/domain-error.js';
import { DB } from '../../common/infra/tokens.js';
import { can } from '../../common/permission/policy.js';
import { Publisher } from '../../realtime/publisher/publisher.js';
import {
  assertConversationWritable,
  findChannel,
  requireReadable,
} from '../channels/channel.repo.js';

/** notify.reaction 작업 페이로드 (jobs/notify.ts) */
export interface NotifyReactionJob {
  messageId: string;
  emoji: string;
  userId: string;
}

/** 커서 = "{created_at 원문(마이크로초)}|{userId}". JS Date는 밀리초라 경계 행이 반복되므로 DB 문자열을 그대로 쓴다 */
const encodeCursor = (at: string, uid: string) => Buffer.from(`${at}|${uid}`).toString('base64url');
function decodeCursor(c: string) {
  const [at, uid] = Buffer.from(c, 'base64url').toString().split('|');
  return uid && UUID.test(uid) && at && !Number.isNaN(Date.parse(at)) ? { at, uid } : null;
}

@Injectable()
export class ReactionsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(Publisher) private readonly publisher: Publisher,
  ) {}

  /** 리액션할 수 있는 메시지: 읽을 수 있고, 지워지지 않은 일반 메시지 */
  private async load(actor: Actor, mid: string) {
    if (!UUID.test(mid)) throw notFound();
    const [m] = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.workspaceId, actor.workspaceId), eq(messages.id, mid)));
    if (!m || m.deletedAt || m.kind !== 'user') throw notFound();
    const { channel, member } = await requireReadable(
      this.db,
      actor.workspaceId,
      m.channelId,
      actor.userId,
    );
    return { m, channel, member };
  }

  private async count(tx: Tx, wid: string, mid: string, emoji: string) {
    const [r] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(reactions)
      .where(
        and(
          eq(reactions.workspaceId, wid),
          eq(reactions.messageId, mid),
          eq(reactions.emoji, emoji),
        ),
      );
    return r?.n ?? 0;
  }

  /** MSG-07 추가 (멱등). 이모지 종류는 메시지당 50개까지 */
  async add(actor: Actor, mid: string, emoji: string): Promise<ReactionResultDto> {
    const { m, member } = await this.load(actor, mid);
    if (!can(actor, 'message.post', { isChannelMember: !!member }))
      throw new DomainError('FORBIDDEN', '채널에 참여해야 리액션할 수 있습니다');
    const wid = actor.workspaceId;
    const { result } = await this.publisher.run(async (tx, events) => {
      // 메시지 행을 잠가 같은 메시지의 동시 리액션을 줄 세운다 (종류 상한 검사가 경쟁에 안전하게)
      const [locked] = await tx
        .select({ id: messages.id, deletedAt: messages.deletedAt })
        .from(messages)
        .where(and(eq(messages.workspaceId, wid), eq(messages.id, m.id)))
        .for('update');
      if (!locked || locked.deletedAt) throw notFound();
      const ch = await findChannel(tx, wid, m.channelId);
      if (ch?.archivedAt) throw new DomainError('CHANNEL_ARCHIVED');
      // CH-06 리액션 추가만 막는다. 취소(remove)는 내 메시지 삭제처럼 허용한다
      if (ch) await assertConversationWritable(tx, wid, ch);
      const [{ kinds, has }] = (await tx
        .select({
          kinds: sql<number>`count(DISTINCT ${reactions.emoji})::int`,
          has: sql<boolean>`bool_or(${reactions.emoji} = ${emoji})`,
        })
        .from(reactions)
        .where(and(eq(reactions.workspaceId, wid), eq(reactions.messageId, m.id)))) as [
        { kinds: number; has: boolean | null },
      ];
      if (!has && kinds >= LIMITS.reactionMaxDistinctEmoji)
        throw new DomainError('REACTION_LIMIT_REACHED');
      const inserted = await tx
        .insert(reactions)
        .values({ messageId: m.id, emoji, userId: actor.userId, workspaceId: wid })
        .onConflictDoNothing()
        .returning({ userId: reactions.userId });
      const count = await this.count(tx, wid, m.id, emoji);
      if (inserted.length > 0) {
        events.emit(
          wid,
          'reaction.added',
          { kind: 'channel', channelId: m.channelId },
          {
            messageId: m.id,
            channelId: m.channelId,
            threadRootId: m.threadRootId,
            emoji,
            userId: actor.userId,
            count,
          },
        );
        if (m.userId && m.userId !== actor.userId)
          events.job(wid, 'notify.reaction', {
            messageId: m.id,
            emoji,
            userId: actor.userId,
          } satisfies NotifyReactionJob);
      }
      return { messageId: m.id, emoji, count, reactedByMe: true };
    });
    return result;
  }

  /** MSG-07 취소 (멱등). Activity 항목은 그대로 둔다 */
  async remove(actor: Actor, mid: string, emoji: string): Promise<ReactionResultDto> {
    const { m } = await this.load(actor, mid);
    const wid = actor.workspaceId;
    const { result } = await this.publisher.run(async (tx, events) => {
      const gone = await tx
        .delete(reactions)
        .where(
          and(
            eq(reactions.workspaceId, wid),
            eq(reactions.messageId, m.id),
            eq(reactions.emoji, emoji),
            eq(reactions.userId, actor.userId),
          ),
        )
        .returning({ userId: reactions.userId });
      const count = await this.count(tx, wid, m.id, emoji);
      if (gone.length > 0)
        events.emit(
          wid,
          'reaction.removed',
          { kind: 'channel', channelId: m.channelId },
          {
            messageId: m.id,
            channelId: m.channelId,
            threadRootId: m.threadRootId,
            emoji,
            userId: actor.userId,
            count,
          },
        );
      return { messageId: m.id, emoji, count, reactedByMe: false };
    });
    return result;
  }

  /** MSG-07 누른 사람 (누른 순서) */
  async users(
    actor: Actor,
    mid: string,
    emoji: string,
    q: { cursor?: string | undefined; limit: number },
  ): Promise<ReactionUsersResponse> {
    const { m } = await this.load(actor, mid);
    const wid = actor.workspaceId;
    const cur = q.cursor ? decodeCursor(q.cursor) : null;
    if (q.cursor && !cur) throw new DomainError('VALIDATION_FAILED', '커서가 올바르지 않습니다');
    const base = and(
      eq(reactions.workspaceId, wid),
      eq(reactions.messageId, m.id),
      eq(reactions.emoji, emoji),
    );
    const rows = await this.db
      .select({ userId: reactions.userId, at: sql<string>`${reactions.createdAt}::text` })
      .from(reactions)
      .where(
        and(
          base,
          cur
            ? sql`(${reactions.createdAt}, ${reactions.userId}) > (${cur.at}::timestamptz, ${cur.uid}::uuid)`
            : undefined,
        ),
      )
      .orderBy(asc(reactions.createdAt), asc(reactions.userId))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    const [{ n }] = (await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(reactions)
      .where(base)) as [{ n: number }];
    return {
      userIds: page.map((r) => r.userId),
      total: n,
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.at, last.userId) : null,
    };
  }
}
