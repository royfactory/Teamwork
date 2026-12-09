import { Body, Controller, Get, Inject, Post, UseGuards } from '@nestjs/common';
import {
  channelMembers,
  channels,
  users,
  workspaceEventCounters,
  workspaceMembers,
  workspaces,
  type Database,
} from '@weave/db';
import {
  CreateWorkspaceBody,
  type BootstrapResponse,
  type CreateWorkspaceResponse,
  type WorkspaceListItemDto,
  type WorkspaceRole,
} from '@weave/shared';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { Actor, AuthUser } from '../../common/auth/context.js';
import { CurrentActor, CurrentUser } from '../../common/auth/decorators.js';
import { WorkspaceGuard } from '../../common/auth/workspace.guard.js';
import { PG_UNIQUE_VIOLATION, pgErrorCode } from '../../common/db/tx.js';
import { DomainError, notFound } from '../../common/errors/domain-error.js';
import type { Connections } from '../../common/infra/connections.js';
import { CONNECTIONS, DB } from '../../common/infra/tokens.js';
import { limitWrite } from '../../common/rate-limit/rate-limit.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { Publisher } from '../../realtime/publisher/publisher.js';
import { dmMemberMap, dmReadOnlyReasons, isDm, toChannelDto } from '../channels/channel.repo.js';
import { writeMessage } from '../messages/message.writer.js';
import { unreadActivityCounts } from '../activity/activity.repo.js';
import { myDrafts } from '../drafts/drafts.js';
import { toNotificationPrefs } from '../notifications/notifications.controller.js';
import { unreadThreadCount } from '../threads/threads.service.js';
import { toUserDto } from '../users/user.mapper.js';
import { settingsOf, toWorkspaceDetailDto, toWorkspaceDto } from './workspace.mapper.js';
import { claimSlug } from './workspace.repo.js';

@Controller('workspaces')
export class WorkspacesController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(Publisher) private readonly publisher: Publisher,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  /**
   * WS-02 내가 참여한 워크스페이스 (좌측 레일) + 안 읽음 점·멘션 뱃지 요약.
   * 워크스페이스 수와 무관하게 쿼리 한 번 (상관 서브쿼리, 각각 workspace_id 선두 인덱스를 탄다).
   * 안 읽음 = 보관되지 않은, 숨기지 않은, 음소거하지 않은 내 대화방 중 하나라도 last_unread_seq > last_read_seq
   * 멘션 수 = 사이드바에 보이는 대화방(활성·숨기지 않음·보관 안 됨)의 mention_inbox 행 수. 음소거 대화방도 포함
   */
  @Get()
  async list(@CurrentUser() me: AuthUser): Promise<WorkspaceListItemDto[]> {
    const hasUnread = sql<boolean>`EXISTS (
      SELECT 1 FROM channel_members cm
        JOIN channels c ON c.id = cm.channel_id AND c.workspace_id = cm.workspace_id
       WHERE cm.workspace_id = ${workspaceMembers.workspaceId}
         AND cm.user_id = ${workspaceMembers.userId}
         AND cm.left_at IS NULL
         AND cm.hidden_at IS NULL
         AND cm.muted = false
         AND c.archived_at IS NULL
         AND c.last_unread_seq > cm.last_read_seq)`;
    // 사이드바에 보이는 대화방의 멘션만 센다. 음소거 대화방의 멘션은 센다 (멘션은 음소거를 뚫는다, CH-08)
    const mentionCount = sql<number>`(
      SELECT count(*) FROM mention_inbox mi
        JOIN channel_members cm ON cm.channel_id = mi.channel_id AND cm.user_id = mi.user_id
         AND cm.workspace_id = mi.workspace_id
        JOIN channels c ON c.id = mi.channel_id AND c.workspace_id = mi.workspace_id
       WHERE mi.workspace_id = ${workspaceMembers.workspaceId}
         AND mi.user_id = ${workspaceMembers.userId}
         AND cm.left_at IS NULL
         AND cm.hidden_at IS NULL
         AND c.archived_at IS NULL)::int`;
    const rows = await this.db
      .select({ w: workspaces, role: workspaceMembers.role, hasUnread, mentionCount })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(and(eq(workspaceMembers.userId, me.userId), eq(workspaceMembers.status, 'active')))
      .orderBy(asc(workspaceMembers.joinedAt));
    return rows.map((r) => ({
      ...toWorkspaceDto(r.w, r.role as WorkspaceRole),
      hasUnread: r.hasUnread,
      mentionCount: r.mentionCount,
    }));
  }

  /** WS-01 워크스페이스 생성: 만든 사람이 소유자, #general 자동 생성 */
  @Post()
  async create(
    @CurrentUser() me: AuthUser,
    @Body(new ZodPipe(CreateWorkspaceBody)) body: ReturnType<typeof CreateWorkspaceBody.parse>,
  ): Promise<CreateWorkspaceResponse> {
    await limitWrite(this.conn.redis, 'workspace-create', me.userId);
    try {
      const { result } = await this.publisher.run(async (tx, events) => {
        const wid = uuidv7();
        // WS-05 다른 워크스페이스가 30일 안에 쓰던 slug는 아직 쓸 수 없다 (이전 URL이 그쪽으로 간다)
        if (!(await claimSlug(tx, null, body.slug))) throw new DomainError('SLUG_TAKEN');
        const [w] = await tx
          .insert(workspaces)
          .values({ id: wid, name: body.name, slug: body.slug, ownerId: me.userId })
          .returning();
        await tx
          .insert(workspaceMembers)
          .values({ workspaceId: wid, userId: me.userId, role: 'owner' });
        await tx.insert(workspaceEventCounters).values({ workspaceId: wid });
        const [general] = await tx
          .insert(channels)
          .values({
            workspaceId: wid,
            type: 'public',
            name: 'general',
            isGeneral: true,
            createdBy: me.userId,
            memberCount: 1,
            topic: '모두가 함께하는 채널',
          })
          .returning();
        await tx
          .insert(channelMembers)
          .values({ channelId: general!.id, userId: me.userId, workspaceId: wid });
        await writeMessage(tx, events, {
          kind: 'system',
          wid,
          channelId: general!.id,
          systemType: 'member_joined',
          systemData: { userIds: [me.userId] },
        });
        const [fresh] = await tx
          .select()
          .from(channels)
          .where(and(eq(channels.workspaceId, wid), eq(channels.id, general!.id)));
        return { workspace: toWorkspaceDto(w!, 'owner'), generalChannel: toChannelDto(fresh!) };
      });
      return result;
    } catch (err) {
      if (pgErrorCode(err) === PG_UNIQUE_VIOLATION) throw new DomainError('SLUG_TAKEN');
      throw err;
    }
  }

  /** 04 §6.3 bootstrap: 요청 한 번으로 사이드바를 그린다 (WS-02, CH-08, NOTI-01) */
  @Get(':wid/bootstrap')
  @UseGuards(WorkspaceGuard)
  async bootstrap(@CurrentActor() actor: Actor): Promise<BootstrapResponse> {
    const wid = actor.workspaceId;
    // 이벤트 커서를 먼저 읽는다: 이후 바뀐 내용은 WS 이벤트로 받으므로 놓치지 않는다
    const [counter] = await this.db
      .select()
      .from(workspaceEventCounters)
      .where(eq(workspaceEventCounters.workspaceId, wid));
    const [w] = await this.db.select().from(workspaces).where(eq(workspaces.id, wid));
    if (!w || !counter) throw notFound();

    const rows = await this.db
      .select({
        c: channels,
        lastReadSeq: channelMembers.lastReadSeq,
        muted: channelMembers.muted,
        notify: channelMembers.notify,
        mentionCount: sql<number>`COALESCE(mi.n, 0)::int`,
      })
      .from(channelMembers)
      .innerJoin(channels, eq(channels.id, channelMembers.channelId))
      .leftJoin(
        sql`(SELECT channel_id, count(*) AS n FROM mention_inbox WHERE user_id = ${actor.userId} AND workspace_id = ${wid} GROUP BY channel_id) mi`,
        sql`mi.channel_id = ${channels.id}`,
      )
      .where(
        and(
          eq(channelMembers.workspaceId, wid),
          eq(channelMembers.userId, actor.userId),
          isNull(channelMembers.leftAt),
          isNull(channelMembers.hiddenAt),
          isNull(channels.archivedAt),
        ),
      );
    const dms = await dmMemberMap(
      this.db,
      wid,
      rows.filter((r) => isDm(r.c)).map((r) => r.c.id),
    );
    const readOnly = await dmReadOnlyReasons(
      this.db,
      wid,
      rows.map((r) => r.c),
    );

    const everyone = await this.db
      .select({ u: users, status: workspaceMembers.status })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(eq(workspaceMembers.workspaceId, wid));
    const members = everyone.filter((m) => m.status === 'active');
    // ADM-02/WS-06 비활성화·나간 멤버는 이름 표시 전용 목록으로 따로 준다 (멘션 자동완성·DM 대상에 섞이지 않게)
    const inactive = everyone.filter((m) => m.status === 'deactivated' || m.status === 'left');

    const meRow = members.find((m) => m.u.id === actor.userId)?.u;
    const [memberRow] = await this.db
      .select()
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, wid), eq(workspaceMembers.userId, actor.userId)));
    const [threadsUnread, activityUnread, drafts] = await Promise.all([
      unreadThreadCount(this.db, wid, actor.userId),
      unreadActivityCounts(this.db, wid, [actor.userId]),
      myDrafts(this.db, wid, actor.userId),
    ]);

    return {
      workspace: toWorkspaceDetailDto(w, actor.role),
      me: { userId: actor.userId, role: actor.role, manualAway: meRow?.presenceManual === 'away' },
      channels: rows.map((r) => ({
        ...toChannelDto(r.c, dms.get(r.c.id) ?? null, readOnly.get(r.c.id) ?? null),
        lastUnreadSeq: r.c.lastUnreadSeq,
        lastReadSeq: r.lastReadSeq,
        hasUnread: r.c.lastUnreadSeq > r.lastReadSeq,
        mentionCount: r.mentionCount,
        muted: r.muted,
        notify: r.notify as 'default' | 'all' | 'mentions' | 'none',
      })),
      users: members.map((m) => toUserDto(m.u)),
      inactiveUsers: inactive.map((m) => {
        const u = toUserDto(m.u);
        return {
          user: {
            id: u.id,
            name: u.name,
            displayName: u.displayName,
            avatarUrl: u.avatarUrl,
            avatarUrls: u.avatarUrls ?? null,
          },
          status: m.status as 'deactivated' | 'left',
        };
      }),
      threads: { unreadCount: threadsUnread },
      activity: { unreadCount: activityUnread.get(actor.userId) ?? 0 },
      drafts,
      ...(memberRow ? { notifications: toNotificationPrefs(memberRow) } : {}),
      limits: { maxFileSizeMb: settingsOf(w).maxFileSizeMb },
      eventSeq: counter.lastSeq,
    };
  }
}
