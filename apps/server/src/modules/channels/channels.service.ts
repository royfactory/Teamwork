import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  activities,
  channelMembers,
  channels,
  mentionInbox,
  workspaceMembers,
  workspaces,
  type Database,
} from '@weave/db';
import {
  LIMITS,
  normalizeChannelName,
  type AddMembersBody,
  type BrowseChannelDto,
  type ChannelDto,
  type ChannelPrefsDto,
  type ChannelMemberDto,
  type CreateChannelBody,
  type UpdateChannelBody,
  type UpdateChannelPrefsBody,
} from '@weave/shared';
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Actor } from '../../common/auth/context.js';
import { PG_UNIQUE_VIOLATION, pgErrorCode, type Tx } from '../../common/db/tx.js';
import { DomainError, notFound } from '../../common/errors/domain-error.js';
import { DB } from '../../common/infra/tokens.js';
import { can, type Action } from '../../common/permission/policy.js';
import { Publisher, type EventBuffer } from '../../realtime/publisher/publisher.js';
import { writeMessage } from '../messages/message.writer.js';
import {
  activeMember,
  activeMemberIds,
  channelDto,
  findChannel,
  isDm,
  requireReadable,
  toChannelDto,
  type ChannelRow,
} from './channel.repo.js';

const forbid = () => new DomainError('FORBIDDEN');
/** 규칙 2: id만으로 채널 행을 건드리지 않는다 */
const sameChannel = (c: Pick<ChannelRow, 'workspaceId' | 'id'>) =>
  and(eq(channels.workspaceId, c.workspaceId), eq(channels.id, c.id));
const audienceOf = (c: ChannelRow) =>
  c.type === 'public'
    ? ({ kind: 'workspace' } as const)
    : ({ kind: 'channel', channelId: c.id } as const);

/** 트랜잭션 안에서 채널 행을 잠그고 다시 읽는다. 검사 이후 바뀐 상태(type, archived)로 판단하기 위해서다 */
async function lockChannel(tx: Tx, wid: string, cid: string): Promise<ChannelRow> {
  const c = await findChannel(tx, wid, cid, true);
  if (!c) throw notFound();
  return c;
}
async function reload(tx: Tx, c: Pick<ChannelRow, 'workspaceId' | 'id'>): Promise<ChannelRow> {
  return (await findChannel(tx, c.workspaceId, c.id))!;
}

@Injectable()
export class ChannelsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(Publisher) private readonly publisher: Publisher,
  ) {}

  private normalize(name: string): string {
    const r = normalizeChannelName(name);
    if (!r.ok) throw new DomainError('CHANNEL_NAME_INVALID', undefined, { reason: r.reason });
    return r.name;
  }

  private async assertCan(
    actor: Actor,
    action: Action,
    c: ChannelRow | null,
    extra: { workspaceAllowsMembers?: boolean } = {},
  ) {
    const isChannelMember = c
      ? !!(await activeMember(this.db, c.workspaceId, c.id, actor.userId))
      : false;
    if (
      !can(actor, action, {
        isChannelMember,
        isChannelCreator: !!c && c.createdBy === actor.userId && isChannelMember,
        ...extra,
      })
    ) {
      // 비공개 채널은 멤버가 아니면 존재를 숨긴다
      throw c && c.type !== 'public' && !isChannelMember ? notFound() : forbid();
    }
  }

  /** 대화방에 멤버를 넣고 시스템 메시지·이벤트를 남긴다. 이미 있으면 건너뛴다 (나갔던 사람은 다시 활성화) */
  /** 다른 모듈(초대 수락 등)도 같은 규칙으로 멤버를 넣는다 */
  async addMembersTx(
    tx: Tx,
    events: EventBuffer,
    channel: Pick<ChannelRow, 'workspaceId' | 'id'>,
    userIds: string[],
    { systemMessage = true } = {},
  ) {
    if (userIds.length === 0) return [];
    // 채널 행을 잠근다: 동시에 참여·추가해도 한 번만 넣고, last_seq도 최신 값으로 읽는다
    const c = await lockChannel(tx, channel.workspaceId, channel.id);
    const existing = new Set(await activeMemberIds(tx, c.workspaceId, c.id));
    const toAdd = [...new Set(userIds)].filter((u) => !existing.has(u));
    if (toAdd.length === 0) return [];
    await tx
      .insert(channelMembers)
      .values(
        toAdd.map((userId) => ({
          channelId: c.id,
          userId,
          workspaceId: c.workspaceId,
          lastReadSeq: c.lastSeq,
        })),
      )
      .onConflictDoUpdate({
        target: [channelMembers.channelId, channelMembers.userId],
        set: {
          leftAt: null,
          hiddenAt: null,
          joinedAt: new Date(),
          lastReadSeq: sql`excluded.last_read_seq`,
        },
      });
    const [fresh] = await tx
      .update(channels)
      .set({ memberCount: sql`${channels.memberCount} + ${toAdd.length}`, updatedAt: new Date() })
      .where(sameChannel(c))
      .returning();
    if (systemMessage)
      await writeMessage(tx, events, {
        kind: 'system',
        wid: c.workspaceId,
        channelId: c.id,
        systemType: 'member_joined',
        systemData: { userIds: toAdd },
      });
    const after = await reload(tx, c);
    const dto = toChannelDto(after ?? fresh!, isDm(c) ? [...existing, ...toAdd] : null);
    // Gateway는 member_joined를 받으면 구독 대상에 먼저 추가한 뒤 전달한다 (새 멤버도 이 이벤트를 받는다)
    events.emit(
      c.workspaceId,
      'channel.member_joined',
      { kind: 'channel', channelId: c.id },
      { channel: dto, userIds: toAdd },
    );
    return toAdd;
  }

  /** 워크스페이스의 활성 멤버만 남긴다 */
  private async activeWorkspaceUsers(
    tx: Tx | Database,
    wid: string,
    userIds: string[],
  ): Promise<string[]> {
    if (userIds.length === 0) return [];
    const rows = await tx
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, wid),
          inArray(workspaceMembers.userId, userIds),
          eq(workspaceMembers.status, 'active'),
        ),
      );
    return rows.map((r) => r.userId);
  }

  /** CH-03 채널 브라우저: 공개 채널 + 내가 멤버인 비공개 채널 */
  async browse(
    actor: Actor,
    q: { q?: string | undefined; sort: 'name' | 'members' | 'recent'; archived: 'true' | 'false' },
  ): Promise<BrowseChannelDto[]> {
    const mine = sql`EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = ${channels.id} AND cm.user_id = ${actor.userId} AND cm.left_at IS NULL)`;
    const rows = await this.db
      .select({ c: channels, joined: sql<boolean>`${mine}` })
      .from(channels)
      .where(
        and(
          eq(channels.workspaceId, actor.workspaceId),
          sql`(${channels.type} = 'public' OR (${channels.type} = 'private' AND ${mine}))`,
          q.archived === 'true' ? isNotNull(channels.archivedAt) : isNull(channels.archivedAt),
          q.q ? ilike(channels.name, `%${q.q.replace(/[%_\\]/g, '\\$&')}%`) : undefined,
        ),
      )
      .orderBy(
        q.sort === 'members'
          ? desc(channels.memberCount)
          : q.sort === 'recent'
            ? desc(channels.createdAt)
            : asc(channels.name),
      )
      .limit(500);
    return rows.map((r) => ({ ...toChannelDto(r.c), joined: r.joined }));
  }

  /** CH-01 채널 생성 */
  async create(actor: Actor, body: CreateChannelBody): Promise<ChannelDto> {
    const name = this.normalize(body.name);
    const [w] = await this.db
      .select({ settings: workspaces.settings })
      .from(workspaces)
      .where(eq(workspaces.id, actor.workspaceId));
    await this.assertCan(actor, 'channel.create', null, {
      workspaceAllowsMembers: w?.settings.whoCanCreateChannels !== 'admins',
    });
    try {
      const { result } = await this.publisher.run(async (tx, events) => {
        const [c] = await tx
          .insert(channels)
          .values({
            workspaceId: actor.workspaceId,
            type: body.type,
            name,
            purpose: body.purpose || null,
            createdBy: actor.userId,
          })
          .returning();
        const invited = await this.activeWorkspaceUsers(
          tx,
          actor.workspaceId,
          body.memberIds ?? [],
        );
        await this.addMembersTx(tx, events, c!, [actor.userId, ...invited]);
        const dto = toChannelDto(await reload(tx, c!));
        if (body.type === 'public')
          events.emit(
            actor.workspaceId,
            'channel.created',
            { kind: 'workspace' },
            { channel: dto },
          );
        return dto;
      });
      return result;
    } catch (err) {
      if (pgErrorCode(err) === PG_UNIQUE_VIOLATION) throw new DomainError('CHANNEL_NAME_TAKEN');
      throw err;
    }
  }

  async get(actor: Actor, cid: string): Promise<ChannelDto> {
    const { channel } = await requireReadable(this.db, actor.workspaceId, cid, actor.userId);
    return channelDto(this.db, channel);
  }

  /** CH-02 이름·주제·설명 편집 + 시스템 메시지 */
  async update(actor: Actor, cid: string, body: UpdateChannelBody): Promise<ChannelDto> {
    const { channel: c } = await requireReadable(this.db, actor.workspaceId, cid, actor.userId);
    if (isDm(c)) throw forbid();
    if (c.archivedAt) throw new DomainError('CHANNEL_ARCHIVED');
    const name = body.name !== undefined ? this.normalize(body.name) : undefined;
    if (name !== undefined && name !== c.name) {
      if (c.isGeneral) throw new DomainError('GENERAL_CHANNEL_PROTECTED');
      await this.assertCan(actor, 'channel.rename', c);
    }
    if (body.topic !== undefined || body.purpose !== undefined)
      await this.assertCan(actor, 'channel.edit_topic', c);
    try {
      const { result } = await this.publisher.run(async (tx, events) => {
        // 검사 이후 보관·비공개 전환이 끼어들었을 수 있으므로 잠그고 다시 확인한다
        const cur = await lockChannel(tx, c.workspaceId, c.id);
        if (cur.archivedAt) throw new DomainError('CHANNEL_ARCHIVED');
        if (
          cur.type !== 'public' &&
          !(await activeMember(tx, cur.workspaceId, cur.id, actor.userId))
        )
          throw notFound();
        const changes: Array<
          ['renamed' | 'topic_changed' | 'purpose_changed', string | null, string | null]
        > = [];
        if (name !== undefined && name !== cur.name) changes.push(['renamed', cur.name, name]);
        if (body.topic !== undefined && body.topic !== (cur.topic ?? ''))
          changes.push(['topic_changed', cur.topic, body.topic || null]);
        if (body.purpose !== undefined && body.purpose !== (cur.purpose ?? ''))
          changes.push(['purpose_changed', cur.purpose, body.purpose || null]);
        if (changes.length === 0) return toChannelDto(cur);
        await tx
          .update(channels)
          .set({
            ...(name !== undefined ? { name } : {}),
            ...(body.topic !== undefined ? { topic: body.topic || null } : {}),
            ...(body.purpose !== undefined ? { purpose: body.purpose || null } : {}),
            updatedAt: new Date(),
          })
          .where(sameChannel(cur));
        for (const [systemType, oldValue, newValue] of changes) {
          await writeMessage(tx, events, {
            kind: 'system',
            wid: cur.workspaceId,
            channelId: cur.id,
            systemType,
            systemData: { userId: actor.userId, old: oldValue, new: newValue },
          });
        }
        const fresh = await reload(tx, cur);
        const dto = toChannelDto(fresh);
        events.emit(cur.workspaceId, 'channel.updated', audienceOf(fresh), { channel: dto });
        return dto;
      });
      return result;
    } catch (err) {
      if (pgErrorCode(err) === PG_UNIQUE_VIOLATION) throw new DomainError('CHANNEL_NAME_TAKEN');
      throw err;
    }
  }

  /** CH-05 보관 / 보관 해제 */
  async setArchived(actor: Actor, cid: string, archived: boolean): Promise<ChannelDto> {
    const { channel: c } = await requireReadable(this.db, actor.workspaceId, cid, actor.userId);
    if (isDm(c)) throw forbid();
    if (c.isGeneral) throw new DomainError('GENERAL_CHANNEL_PROTECTED');
    await this.assertCan(actor, archived ? 'channel.archive' : 'channel.unarchive', c);
    if (!!c.archivedAt === archived) return toChannelDto(c);
    const { result } = await this.publisher.run(async (tx, events) => {
      const cur = await lockChannel(tx, c.workspaceId, c.id);
      // 동시에 두 번 보관해도 시스템 메시지·이벤트는 한 번만
      if (!!cur.archivedAt === archived) return toChannelDto(cur);
      if (!archived)
        await tx
          .update(channels)
          .set({ archivedAt: null, archivedBy: null })
          .where(sameChannel(cur));
      // 시스템 메시지는 보관 전에 쓴다 (보관된 채널에는 사용자 메시지를 쓸 수 없다)
      await writeMessage(tx, events, {
        kind: 'system',
        wid: cur.workspaceId,
        channelId: cur.id,
        systemType: archived ? 'archived' : 'unarchived',
        systemData: { userId: actor.userId },
      });
      if (archived)
        await tx
          .update(channels)
          .set({ archivedAt: new Date(), archivedBy: actor.userId })
          .where(sameChannel(cur));
      const fresh = await reload(tx, cur);
      const dto = toChannelDto(fresh);
      events.emit(
        cur.workspaceId,
        archived ? 'channel.archived' : 'channel.unarchived',
        audienceOf(fresh),
        { channel: dto },
      );
      return dto;
    });
    return result;
  }

  /**
   * CH-02 공개 → 비공개 전환 (관리자·소유자). 되돌리는 경로는 없다.
   * 전환 후 비멤버에게는 미리보기·브라우저·메시지 모두 404가 된다 (requireReadable)
   */
  async makePrivate(actor: Actor, cid: string): Promise<ChannelDto> {
    const { channel: c } = await requireReadable(this.db, actor.workspaceId, cid, actor.userId);
    if (isDm(c)) throw forbid();
    if (c.type !== 'public') throw new DomainError('CONFLICT', '이미 비공개 채널입니다');
    if (c.isGeneral) throw new DomainError('GENERAL_CHANNEL_PROTECTED');
    if (c.archivedAt) throw new DomainError('CHANNEL_ARCHIVED');
    await this.assertCan(actor, 'channel.make_private', c);
    const { result } = await this.publisher.run(async (tx, events) => {
      // 동시에 두 번 눌러도 시스템 메시지가 한 번만 남도록 조건부 UPDATE로 전환한다
      const [switched] = await tx
        .update(channels)
        .set({ type: 'private', updatedAt: new Date() })
        .where(
          and(
            eq(channels.workspaceId, c.workspaceId),
            eq(channels.id, c.id),
            eq(channels.type, 'public'),
            eq(channels.isGeneral, false),
            isNull(channels.archivedAt),
          ),
        )
        .returning({ id: channels.id });
      if (!switched) throw new DomainError('CONFLICT', '이미 비공개 채널입니다');
      await writeMessage(tx, events, {
        kind: 'system',
        wid: c.workspaceId,
        channelId: c.id,
        systemType: 'made_private',
        systemData: { userId: actor.userId },
      });
      const dto = toChannelDto(await reload(tx, c));
      // 이제 비공개이므로 멤버에게만 알린다
      events.emit(
        c.workspaceId,
        'channel.updated',
        { kind: 'channel', channelId: c.id },
        { channel: dto },
      );
      return dto;
    });
    return result;
  }

  /** CH-08 음소거 · NOTI-03 대화방별 알림. 활성 멤버만 (아니면 404). 본인의 다른 기기에 동기화한다 */
  async updatePrefs(
    actor: Actor,
    cid: string,
    body: UpdateChannelPrefsBody,
  ): Promise<ChannelPrefsDto> {
    const c = await findChannel(this.db, actor.workspaceId, cid);
    if (!c) throw notFound();
    const { result } = await this.publisher.run(async (tx, events) => {
      const [before] = await tx
        .select({ muted: channelMembers.muted, notify: channelMembers.notify })
        .from(channelMembers)
        .where(
          and(
            eq(channelMembers.workspaceId, actor.workspaceId),
            eq(channelMembers.channelId, c.id),
            eq(channelMembers.userId, actor.userId),
            isNull(channelMembers.leftAt),
          ),
        )
        .for('update');
      if (!before) throw notFound();
      const next = {
        muted: body.muted ?? before.muted,
        notify: body.notify ?? (before.notify as ChannelPrefsDto['notify']),
      };
      const prefs: ChannelPrefsDto = { channelId: c.id, ...next };
      if (next.muted === before.muted && next.notify === before.notify) return prefs;
      await tx
        .update(channelMembers)
        .set(next)
        .where(
          and(
            eq(channelMembers.workspaceId, actor.workspaceId),
            eq(channelMembers.channelId, c.id),
            eq(channelMembers.userId, actor.userId),
          ),
        );
      events.emit(
        actor.workspaceId,
        'channel.prefs_updated',
        { kind: 'user', userId: actor.userId },
        prefs,
      );
      return prefs;
    });
    return result;
  }

  /** CH-03 공개 채널 참여 */
  async join(actor: Actor, cid: string): Promise<ChannelDto> {
    const c = await findChannel(this.db, actor.workspaceId, cid);
    if (!c || c.type !== 'public') throw notFound();
    if (c.archivedAt) throw new DomainError('CHANNEL_ARCHIVED');
    const { result } = await this.publisher.run(async (tx, events) => {
      // 검사 이후 비공개 전환·보관이 끼어들었을 수 있다
      const cur = await lockChannel(tx, c.workspaceId, c.id);
      if (cur.type !== 'public') throw notFound();
      if (cur.archivedAt) throw new DomainError('CHANNEL_ARCHIVED');
      await this.addMembersTx(tx, events, cur, [actor.userId]);
      return toChannelDto(await reload(tx, cur));
    });
    return result;
  }

  async members(actor: Actor, cid: string): Promise<ChannelMemberDto[]> {
    await requireReadable(this.db, actor.workspaceId, cid, actor.userId);
    // ADM-02 비활성화된 멤버는 채널 멤버십이 남아 있어도(재활성화 때 복원) 목록·멘션 자동완성에서 뺀다
    const rows = await this.db
      .select({ userId: channelMembers.userId, joinedAt: channelMembers.joinedAt })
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
          eq(channelMembers.workspaceId, actor.workspaceId),
          eq(channelMembers.channelId, cid),
          isNull(channelMembers.leftAt),
        ),
      )
      .orderBy(asc(channelMembers.joinedAt));
    return rows.map((r) => ({ userId: r.userId, joinedAt: r.joinedAt.toISOString() }));
  }

  /** CH-04 멤버 추가 (채널 멤버 누구나) */
  async addMembers(actor: Actor, cid: string, body: AddMembersBody): Promise<ChannelDto> {
    const { channel: c } = await requireReadable(this.db, actor.workspaceId, cid, actor.userId);
    if (isDm(c)) throw forbid(); // DM에 사람을 더하면 새 그룹 DM이 된다 (CH-07)
    if (c.archivedAt) throw new DomainError('CHANNEL_ARCHIVED');
    await this.assertCan(actor, 'channel.add_member', c);
    const { result } = await this.publisher.run(async (tx, events) => {
      const cur = await lockChannel(tx, c.workspaceId, c.id);
      if (cur.archivedAt) throw new DomainError('CHANNEL_ARCHIVED');
      const valid = await this.activeWorkspaceUsers(tx, cur.workspaceId, body.userIds);
      await this.addMembersTx(tx, events, cur, valid);
      return channelDto(tx, await reload(tx, cur));
    });
    return result;
  }

  /** CH-04 내보내기(생성자·관리자) / 나가기(본인). #general은 나갈 수 없다 */
  async removeMember(actor: Actor, cid: string, userId: string): Promise<void> {
    const { channel: c } = await requireReadable(this.db, actor.workspaceId, cid, actor.userId);
    if (isDm(c)) throw forbid();
    if (c.isGeneral) throw new DomainError('GENERAL_CHANNEL_PROTECTED');
    const self = userId === actor.userId;
    if (!self) await this.assertCan(actor, 'channel.remove_member', c);
    const target = await activeMember(this.db, c.workspaceId, c.id, userId);
    if (!target) throw notFound();
    await this.publisher.run(async (tx, events) => {
      const cur = await lockChannel(tx, c.workspaceId, c.id);
      // 이미 나갔으면(동시 요청) 아무것도 하지 않는다: 인원 수·시스템 메시지가 두 번 반영되지 않게
      const [left] = await tx
        .update(channelMembers)
        .set({ leftAt: new Date() })
        .where(
          and(
            eq(channelMembers.workspaceId, cur.workspaceId),
            eq(channelMembers.channelId, cur.id),
            eq(channelMembers.userId, userId),
            isNull(channelMembers.leftAt),
          ),
        )
        .returning({ userId: channelMembers.userId });
      if (!left) return;
      // ADM-03 나간·내보내진 대화방의 안 읽은 멘션은 지우고 Activity는 읽음으로 (이메일·뱃지로 본문이 새지 않게)
      await tx
        .delete(mentionInbox)
        .where(
          and(
            eq(mentionInbox.workspaceId, cur.workspaceId),
            eq(mentionInbox.channelId, cur.id),
            eq(mentionInbox.userId, userId),
          ),
        );
      await tx
        .update(activities)
        .set({ readAt: new Date() })
        .where(
          and(
            eq(activities.workspaceId, cur.workspaceId),
            eq(activities.channelId, cur.id),
            eq(activities.userId, userId),
            isNull(activities.readAt),
          ),
        );
      await tx
        .update(channels)
        .set({ memberCount: sql`${channels.memberCount} - 1`, updatedAt: new Date() })
        .where(sameChannel(cur));
      await writeMessage(tx, events, {
        kind: 'system',
        wid: cur.workspaceId,
        channelId: cur.id,
        systemType: 'member_left',
        systemData: { userIds: [userId], by: self ? null : actor.userId },
      });
      // Gateway는 member_left를 나간 사람에게도 전달한 뒤 구독 대상에서 뺀다
      events.emit(
        cur.workspaceId,
        'channel.member_left',
        { kind: 'channel', channelId: cur.id },
        { channel: toChannelDto(await reload(tx, cur)), userIds: [userId] },
      );
    });
  }

  /** CH-06/07 DM 열기: 같은 멤버 구성이면 기존 DM, 없으면 새로 만든다 */
  async openDm(actor: Actor, otherIds: string[]): Promise<ChannelDto> {
    const others = [...new Set(otherIds)].filter((u) => u !== actor.userId);
    const valid = await this.activeWorkspaceUsers(this.db, actor.workspaceId, others);
    if (valid.length !== others.length) throw notFound();
    const memberIds = [...new Set([actor.userId, ...valid])].sort();
    if (memberIds.length > LIMITS.groupDmMaxMembers)
      throw new DomainError(
        'VALIDATION_FAILED',
        `그룹 DM은 최대 ${LIMITS.groupDmMaxMembers}명입니다`,
      );
    const type = memberIds.length <= 2 ? 'dm' : 'group_dm';
    const dmKey = createHash('sha256').update(memberIds.join(':')).digest('hex');
    const find = async () => {
      const [c] = await this.db
        .select()
        .from(channels)
        .where(and(eq(channels.workspaceId, actor.workspaceId), eq(channels.dmKey, dmKey)));
      return c;
    };
    const existing = await find();
    if (existing) return toChannelDto(existing, memberIds);
    try {
      const { result } = await this.publisher.run(async (tx, events) => {
        const [c] = await tx
          .insert(channels)
          .values({ workspaceId: actor.workspaceId, type, dmKey, createdBy: actor.userId })
          .returning();
        await this.addMembersTx(tx, events, c!, memberIds, { systemMessage: false });
        return toChannelDto(await reload(tx, c!), memberIds);
      });
      return result;
    } catch (err) {
      if (pgErrorCode(err) === PG_UNIQUE_VIOLATION) {
        const raced = await find();
        if (raced) return toChannelDto(raced, memberIds);
      }
      throw err;
    }
  }
}
