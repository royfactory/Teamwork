import { Inject, Injectable } from '@nestjs/common';
import { channelMembers, channels, files, mentionInbox, messages, type Database } from '@weave/db';
import {
  docHasLinks,
  docToPlainText,
  LIMITS,
  type Doc,
  type ListMessagesResponse,
  type MessageDto,
  type ReadAllResponse,
  type ReadStateDto,
} from '@weave/shared';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { Actor } from '../../common/auth/context.js';
import { UUID } from '../../common/auth/workspace.guard.js';
import { DomainError, notFound } from '../../common/errors/domain-error.js';
import type { Tx } from '../../common/db/tx.js';
import { DB } from '../../common/infra/tokens.js';
import { can } from '../../common/permission/policy.js';
import { Publisher } from '../../realtime/publisher/publisher.js';
import { assertConversationWritable, requireReadable } from '../channels/channel.repo.js';
import { withFiles } from '../files/file.repo.js';
import { withMessageExtras } from '../reactions/reaction.repo.js';
import { toMessageDto, type MessageRow } from './message.mapper.js';
import { prepareDoc, syncMentions } from './mentions.js';
import { threadSummary, writeMessage, type NotifyMessageJob } from './message.writer.js';

/** THR-02 삭제되지 않은 답글 기준으로 루트 요약을 다시 계산한다 */
export async function recountThread(tx: Tx, wid: string, rootId: string) {
  const [root] = await tx
    .update(messages)
    .set({
      replyCount: sql`(SELECT count(*)::int FROM messages r WHERE r.workspace_id = ${wid} AND r.thread_root_id = ${rootId} AND r.deleted_at IS NULL)`,
      lastReplyAt: sql`(SELECT max(r.created_at) FROM messages r WHERE r.workspace_id = ${wid} AND r.thread_root_id = ${rootId} AND r.deleted_at IS NULL)`,
      lastReplySeq: sql`(SELECT max(r.seq) FROM messages r WHERE r.workspace_id = ${wid} AND r.thread_root_id = ${rootId} AND r.deleted_at IS NULL)`,
      replyParticipantIds: sql`COALESCE((SELECT array_agg(u ORDER BY last_at) FROM (SELECT r.user_id AS u, max(r.seq) AS last_at FROM messages r WHERE r.workspace_id = ${wid} AND r.thread_root_id = ${rootId} AND r.deleted_at IS NULL GROUP BY r.user_id ORDER BY last_at DESC LIMIT 5) p), '{}'::uuid[])`,
    })
    .where(and(eq(messages.workspaceId, wid), eq(messages.id, rootId)))
    .returning();
  return root;
}

/** allowEmpty: FILE-01 파일만 보내는 메시지 */
function plain(doc: Doc, allowEmpty = false): string {
  const text = docToPlainText(doc);
  if (text.length === 0 && !allowEmpty)
    throw new DomainError('VALIDATION_FAILED', '빈 메시지는 보낼 수 없습니다');
  if ([...text].length > LIMITS.messageMaxLength)
    throw new DomainError(
      'VALIDATION_FAILED',
      `메시지는 ${LIMITS.messageMaxLength.toLocaleString()}자까지 쓸 수 있습니다`,
    );
  return text;
}

/** 채널 본문 목록: 루트 메시지 + "채널에도 보내기" 답글. 삭제된 메시지는 답글이 있을 때만 placeholder로 남긴다 (MSG-06) */
const timeline = (wid: string, cid: string): SQL =>
  and(
    eq(messages.workspaceId, wid),
    eq(messages.channelId, cid),
    or(isNull(messages.threadRootId), eq(messages.alsoSendToChannel, true)),
    or(isNull(messages.deletedAt), gt(messages.replyCount, 0)),
  )!;

@Injectable()
export class MessagesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(Publisher) private readonly publisher: Publisher,
  ) {}

  /** MSG-09 히스토리: before / after / around(점프) / 최신. 결과는 seq 오름차순 */
  async list(
    actor: Actor,
    cid: string,
    q: {
      before?: number | undefined;
      after?: number | undefined;
      around?: number | undefined;
      limit: number;
    },
  ): Promise<ListMessagesResponse> {
    await requireReadable(this.db, actor.workspaceId, cid, actor.userId);
    const page = async (cond: SQL | undefined, dir: 'asc' | 'desc', n: number) => {
      const rows = await this.db
        .select()
        .from(messages)
        .where(and(timeline(actor.workspaceId, cid), cond))
        .orderBy(dir === 'asc' ? asc(messages.seq) : desc(messages.seq))
        .limit(n + 1);
      return { rows: rows.slice(0, n), more: rows.length > n };
    };
    let older: Awaited<ReturnType<typeof page>> = { rows: [], more: false };
    let newer: Awaited<ReturnType<typeof page>> = { rows: [], more: false };
    if (q.around !== undefined) {
      const half = Math.ceil(q.limit / 2);
      older = await page(lt(messages.seq, q.around), 'desc', half);
      newer = await page(gte(messages.seq, q.around), 'asc', q.limit - half);
    } else if (q.after !== undefined) {
      newer = await page(gt(messages.seq, q.after), 'asc', q.limit);
      older.more = (await page(lte(messages.seq, q.after), 'desc', 0)).more;
    } else {
      older = await page(
        q.before !== undefined ? lt(messages.seq, q.before) : undefined,
        'desc',
        q.limit,
      );
      if (q.before !== undefined)
        newer.more = (await page(gte(messages.seq, q.before), 'asc', 0)).more;
    }
    return {
      messages: await withMessageExtras(
        this.db,
        actor.workspaceId,
        [...older.rows.reverse(), ...newer.rows].map(toMessageDto),
        actor.userId,
      ),
      hasMoreBefore: older.more,
      hasMoreAfter: newer.more,
    };
  }

  /** REST 응답용: 리액션 요약을 채운 MessageDto (MSG-07) */
  private async dto(actor: Actor, m: MessageRow): Promise<MessageDto> {
    return (
      await withMessageExtras(this.db, actor.workspaceId, [toMessageDto(m)], actor.userId)
    )[0]!;
  }

  /** THR-01 답글을 달 루트: 같은 대화방의 루트 메시지(일반 메시지)여야 한다. 루트가 삭제됐어도 스레드는 이어 쓸 수 있다 */
  private async loadRoot(wid: string, cid: string, rootId: string): Promise<MessageRow> {
    const [root] = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.workspaceId, wid), eq(messages.id, rootId)));
    if (!root || root.channelId !== cid || root.kind !== 'user') throw notFound();
    if (root.threadRootId) throw new DomainError('THREAD_NESTING_NOT_ALLOWED');
    return root;
  }

  /** MSG-01 전송 / THR-01 스레드 답글. 같은 clientMsgId로 다시 보내면 기존 메시지를 돌려준다 */
  async send(
    actor: Actor,
    cid: string,
    body: {
      clientMsgId: string;
      contentJson: Doc;
      threadRootId?: string | undefined;
      alsoSendToChannel?: boolean | undefined;
      fileIds?: string[] | undefined;
    },
  ): Promise<{ message: MessageDto; created: boolean }> {
    const { channel, member } = await requireReadable(
      this.db,
      actor.workspaceId,
      cid,
      actor.userId,
    );
    if (!can(actor, 'message.post', { isChannelMember: !!member }))
      throw new DomainError('FORBIDDEN', '채널에 참여해야 메시지를 보낼 수 있습니다');
    if (channel.archivedAt) throw new DomainError('CHANNEL_ARCHIVED');
    const prepared = await prepareDoc(this.db, actor.workspaceId, body.contentJson);
    const contentText = plain(prepared.doc, (body.fileIds?.length ?? 0) > 0);
    const existing = await this.findByClientId(
      actor.workspaceId,
      cid,
      actor.userId,
      body.clientMsgId,
    );
    if (existing) return { message: await this.dto(actor, existing), created: false };
    if (body.threadRootId) await this.loadRoot(actor.workspaceId, cid, body.threadRootId);
    try {
      const { result } = await this.publisher.run((tx, events) =>
        writeMessage(tx, events, {
          kind: 'user',
          wid: actor.workspaceId,
          channelId: cid,
          userId: actor.userId,
          clientMsgId: body.clientMsgId,
          contentJson: prepared.doc,
          contentText,
          hasLinks: docHasLinks(prepared.doc),
          mentions: prepared.mentions,
          threadRootId: body.threadRootId ?? null,
          alsoSendToChannel: body.alsoSendToChannel,
          fileIds: body.fileIds,
        }),
      );
      return { message: await this.dto(actor, result), created: true };
    } catch (err) {
      // 동시에 같은 clientMsgId로 두 번 온 경우: UNIQUE(channel_id, user_id, client_msg_id)
      const raced = await this.findByClientId(
        actor.workspaceId,
        cid,
        actor.userId,
        body.clientMsgId,
      );
      if (raced) return { message: await this.dto(actor, raced), created: false };
      throw err;
    }
  }

  private async findByClientId(wid: string, cid: string, uid: string, clientMsgId: string) {
    const [m] = await this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.workspaceId, wid),
          eq(messages.channelId, cid),
          eq(messages.userId, uid),
          eq(messages.clientMsgId, clientMsgId),
        ),
      );
    return m;
  }

  private async loadForChange(actor: Actor, mid: string) {
    if (!UUID.test(mid)) throw notFound();
    const [m] = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.id, mid), eq(messages.workspaceId, actor.workspaceId)));
    if (!m || m.deletedAt || m.kind === 'system') throw notFound();
    const { channel } = await requireReadable(
      this.db,
      actor.workspaceId,
      m.channelId,
      actor.userId,
    );
    return { m, channel };
  }

  /** MSG-11 단건 조회 (링크 공유). 권한이 없으면 404 */
  async get(actor: Actor, mid: string): Promise<MessageDto> {
    if (!UUID.test(mid)) throw notFound();
    const [m] = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.id, mid), eq(messages.workspaceId, actor.workspaceId)));
    if (!m) throw notFound();
    await requireReadable(this.db, actor.workspaceId, m.channelId, actor.userId);
    return this.dto(actor, m);
  }

  /** MSG-05 편집: 자기 메시지만, 시간 제한 없음 */
  async edit(actor: Actor, mid: string, contentJson: Doc): Promise<MessageDto> {
    const { m, channel } = await this.loadForChange(actor, mid);
    if (!can(actor, 'message.edit', { isAuthor: m.userId === actor.userId }))
      throw new DomainError('FORBIDDEN');
    if (channel.archivedAt) throw new DomainError('CHANNEL_ARCHIVED');
    await assertConversationWritable(this.db, actor.workspaceId, channel);
    const prepared = await prepareDoc(this.db, actor.workspaceId, contentJson);
    const clean = prepared.doc;
    const contentText = plain(clean, m.hasFiles);
    const { result } = await this.publisher.run(async (tx, events) => {
      const [row] = await tx
        .update(messages)
        .set({
          contentJson: clean,
          contentText,
          hasLinks: docHasLinks(clean),
          editedAt: new Date(),
        })
        .where(
          and(
            eq(messages.workspaceId, actor.workspaceId),
            eq(messages.id, m.id),
            isNull(messages.deletedAt),
          ),
        )
        .returning();
      if (!row) throw notFound();
      // MSG-03/05 멘션을 맞추고, 이 메시지에서 한 번도 알리지 않은 대상에만 알린다 (뺐다 다시 넣어도 다시 알리지 않음)
      const added = await syncMentions(tx, actor.workspaceId, row.id, prepared.mentions);
      if (added.userIds.length > 0 || added.channel || added.here)
        events.job(actor.workspaceId, 'notify.message', {
          messageId: row.id,
          mentions: added,
          edited: true,
        } satisfies NotifyMessageJob);
      const [dto] = await withFiles(tx, actor.workspaceId, [toMessageDto(row)]);
      events.emit(
        actor.workspaceId,
        'message.updated',
        { kind: 'channel', channelId: m.channelId },
        { message: dto! },
      );
      return row;
    });
    return this.dto(actor, result);
  }

  /** MSG-06 삭제: 자기 메시지 또는 관리자. 소프트 삭제 — 본문은 30일 뒤 Worker가 지운다 (05 §5.6) */
  async delete(actor: Actor, mid: string): Promise<void> {
    const { m } = await this.loadForChange(actor, mid);
    if (!can(actor, 'message.delete', { isAuthor: m.userId === actor.userId }))
      throw new DomainError('FORBIDDEN');
    await this.publisher.run(async (tx, events) => {
      const [row] = await tx
        .update(messages)
        .set({ deletedAt: new Date(), deletedBy: actor.userId })
        .where(
          and(
            eq(messages.workspaceId, actor.workspaceId),
            eq(messages.id, m.id),
            isNull(messages.deletedAt),
          ),
        )
        .returning();
      if (!row) return;
      const wid = actor.workspaceId;
      // FILE-05 첨부도 함께 지운다 (스토리지는 유예 뒤 Worker가 정리)
      await tx
        .update(files)
        .set({ deletedAt: new Date(), deletedBy: actor.userId })
        .where(
          and(eq(files.workspaceId, wid), eq(files.messageId, row.id), isNull(files.deletedAt)),
        );
      const cleared = await tx
        .delete(mentionInbox)
        .where(and(eq(mentionInbox.workspaceId, wid), eq(mentionInbox.messageId, m.id)))
        .returning({ userId: mentionInbox.userId });
      // 답글이 없으면 목록에서 완전히 빠지고(hard), 있으면 "삭제된 메시지" placeholder로 남는다 (MSG-06)
      events.emit(
        wid,
        'message.deleted',
        { kind: 'channel', channelId: m.channelId },
        { message: toMessageDto(row), hard: row.replyCount === 0 },
      );
      // THR-02 답글을 지웠으면 루트 요약을 남은 답글로 다시 계산한다
      if (row.threadRootId) {
        const root = await recountThread(tx, wid, row.threadRootId);
        if (root)
          events.emit(
            wid,
            'thread.updated',
            { kind: 'channel', channelId: m.channelId },
            threadSummary(root),
          );
      }
      // 지워진 멘션만큼 받은 사람의 뱃지를 고친다 (NOTI-01)
      for (const userId of new Set(cleared.map((c) => c.userId))) {
        const [mem] = await tx
          .select({ lastReadSeq: channelMembers.lastReadSeq })
          .from(channelMembers)
          .where(
            and(
              eq(channelMembers.workspaceId, wid),
              eq(channelMembers.channelId, m.channelId),
              eq(channelMembers.userId, userId),
            ),
          );
        if (!mem) continue;
        events.emit(
          wid,
          'read_state.updated',
          { kind: 'user', userId },
          {
            channelId: m.channelId,
            lastReadSeq: mem.lastReadSeq,
            mentionCount: await this.channelMentionCount(tx, wid, userId, m.channelId),
          },
        );
      }
    });
  }

  /** NOTI-01 읽음 위치: 앞으로만 이동한다. 다른 기기에도 반영된다 (read_state.updated) */
  async markRead(actor: Actor, cid: string, seq: number): Promise<ReadStateDto> {
    const { channel, member } = await requireReadable(
      this.db,
      actor.workspaceId,
      cid,
      actor.userId,
    );
    if (!member) throw notFound();
    const target = Math.min(seq, channel.lastSeq);
    const { result } = await this.publisher.run(async (tx, events) => {
      const [updated] = await tx
        .update(channelMembers)
        .set({ lastReadSeq: target })
        .where(
          and(
            eq(channelMembers.workspaceId, actor.workspaceId),
            eq(channelMembers.channelId, cid),
            eq(channelMembers.userId, actor.userId),
            lt(channelMembers.lastReadSeq, target),
          ),
        )
        .returning({ lastReadSeq: channelMembers.lastReadSeq });
      await tx
        .delete(mentionInbox)
        .where(
          and(
            eq(mentionInbox.workspaceId, actor.workspaceId),
            eq(mentionInbox.userId, actor.userId),
            eq(mentionInbox.channelId, cid),
            isNull(mentionInbox.threadRootId),
            lte(mentionInbox.seq, target),
          ),
        );
      const n = await this.channelMentionCount(tx, actor.workspaceId, actor.userId, cid);
      const state = {
        channelId: cid,
        lastReadSeq: updated?.lastReadSeq ?? member.lastReadSeq,
        mentionCount: n,
      };
      if (updated)
        events.emit(
          actor.workspaceId,
          'read_state.updated',
          { kind: 'user', userId: actor.userId },
          state,
        );
      return state;
    });
    return result;
  }

  private async channelMentionCount(tx: Tx, wid: string, uid: string, cid: string) {
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(mentionInbox)
      .where(
        and(
          eq(mentionInbox.workspaceId, wid),
          eq(mentionInbox.userId, uid),
          eq(mentionInbox.channelId, cid),
        ),
      );
    return row?.n ?? 0;
  }

  /**
   * NOTI-01 "여기부터 안 읽음으로 표시": 읽음 위치를 seq - 1로 직접 지정한다 (뒤로도 간다).
   * 되돌린 구간의 멘션은 복원하지 않는다 (05 §4.6). 결과는 권위 있는 값으로 다른 기기에 보낸다
   */
  async markUnread(actor: Actor, cid: string, seq: number): Promise<ReadStateDto> {
    const { channel, member } = await requireReadable(
      this.db,
      actor.workspaceId,
      cid,
      actor.userId,
    );
    if (!member) throw notFound();
    const target = Math.max(0, Math.min(seq - 1, channel.lastSeq));
    const { result } = await this.publisher.run(async (tx, events) => {
      const where = and(
        eq(channelMembers.workspaceId, actor.workspaceId),
        eq(channelMembers.channelId, cid),
        eq(channelMembers.userId, actor.userId),
        isNull(channelMembers.leftAt),
      );
      const [before] = await tx
        .select({ lastReadSeq: channelMembers.lastReadSeq })
        .from(channelMembers)
        .where(where)
        .for('update');
      if (!before) throw notFound();
      if (before.lastReadSeq !== target)
        await tx.update(channelMembers).set({ lastReadSeq: target }).where(where);
      const state: ReadStateDto = {
        channelId: cid,
        lastReadSeq: target,
        mentionCount: await this.channelMentionCount(tx, actor.workspaceId, actor.userId, cid),
      };
      if (before.lastReadSeq !== target)
        events.emit(
          actor.workspaceId,
          'read_state.updated',
          { kind: 'user', userId: actor.userId },
          state,
        );
      return state;
    });
    return result;
  }

  /**
   * NOTI-01 Shift+Esc 워크스페이스 전체 읽음: 내 활성 멤버십 전부를 채널 끝까지 읽음으로 하고,
   * 그 워크스페이스의 멘션 인박스를 비운다. 실제로 바뀐 대화방만 이벤트를 내고 응답에 담는다
   */
  async readAll(actor: Actor): Promise<ReadAllResponse> {
    const wid = actor.workspaceId;
    const uid = actor.userId;
    const { result } = await this.publisher.run(async (tx, events) => {
      const moved = await tx
        .update(channelMembers)
        .set({ lastReadSeq: sql`${channels.lastSeq}` })
        .from(channels)
        .where(
          and(
            eq(channels.id, channelMembers.channelId),
            eq(channels.workspaceId, wid),
            eq(channelMembers.workspaceId, wid),
            eq(channelMembers.userId, uid),
            isNull(channelMembers.leftAt),
            lt(channelMembers.lastReadSeq, channels.lastSeq),
          ),
        )
        .returning({
          channelId: channelMembers.channelId,
          lastReadSeq: channelMembers.lastReadSeq,
        });
      const cleared = await tx
        .delete(mentionInbox)
        .where(and(eq(mentionInbox.workspaceId, wid), eq(mentionInbox.userId, uid)))
        .returning({ channelId: mentionInbox.channelId });
      const states = new Map<string, ReadStateDto>(
        moved.map((m) => [m.channelId, { ...m, mentionCount: 0 }]),
      );
      // 읽음 위치는 그대로지만 멘션(스레드 멘션 등)만 지워진 대화방도 뱃지가 바뀌었으므로 알린다
      const mentionOnly = [...new Set(cleared.map((c) => c.channelId))].filter(
        (cid) => !states.has(cid),
      );
      if (mentionOnly.length > 0) {
        const rows = await tx
          .select({ channelId: channelMembers.channelId, lastReadSeq: channelMembers.lastReadSeq })
          .from(channelMembers)
          .where(
            and(
              eq(channelMembers.workspaceId, wid),
              eq(channelMembers.userId, uid),
              inArray(channelMembers.channelId, mentionOnly),
            ),
          );
        for (const r of rows) states.set(r.channelId, { ...r, mentionCount: 0 });
      }
      const list = [...states.values()];
      for (const state of list)
        events.emit(wid, 'read_state.updated', { kind: 'user', userId: uid }, state);
      return { channels: list };
    });
    return result;
  }
}
