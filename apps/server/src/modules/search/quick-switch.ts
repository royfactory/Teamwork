import { createHash } from 'node:crypto';
import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { channelMembers, channels, users, workspaceMembers, type Database } from '@weave/db';
import { QuickSwitchQuery, type QuickSwitchItem, type QuickSwitchResponse } from '@weave/shared';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Actor } from '../../common/auth/context.js';
import { CurrentActor } from '../../common/auth/decorators.js';
import { WorkspaceGuard } from '../../common/auth/workspace.guard.js';
import { DB } from '../../common/infra/tokens.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { dmMemberMap, toChannelDto } from '../channels/channel.repo.js';
import { toUserDto } from '../users/user.mapper.js';

const like = (q: string) => `%${q.replace(/[%_\\]/g, '\\$&')}%`;
const dmKeyOf = (ids: string[]) =>
  createHash('sha256')
    .update([...ids].sort().join(':'))
    .digest('hex');

/**
 * SRCH-03 빠른 전환기 서버 보강. 접근할 수 있는 것만: 공개 채널(참여 안 해도), 내가 멤버인 비공개 채널·DM,
 * 워크스페이스 활성 멤버. 이름이 검색어로 시작하는 것을 앞에 둔다. pg_bigm 인덱스는 messages에만 있어 ILIKE를 쓴다
 * (채널·멤버는 워크스페이스당 수천 건 이하)
 */
@Controller('workspaces/:wid/quick-switch')
@UseGuards(WorkspaceGuard)
export class QuickSwitchController {
  constructor(@Inject(DB) private readonly db: Database) {}

  @Get()
  async search(
    @CurrentActor() a: Actor,
    @Query(new ZodPipe(QuickSwitchQuery)) q: ReturnType<typeof QuickSwitchQuery.parse>,
  ): Promise<QuickSwitchResponse> {
    const wid = a.workspaceId;
    const pattern = like(q.q.toLowerCase());
    const prefix = `${q.q.toLowerCase().replace(/[%_\\]/g, '\\$&')}%`;
    const mine = sql`EXISTS (SELECT 1 FROM channel_members cm WHERE cm.workspace_id = ${wid} AND cm.channel_id = ${channels.id} AND cm.user_id = ${a.userId} AND cm.left_at IS NULL)`;

    const chans = await this.db
      .select({ c: channels, joined: sql<boolean>`${mine}` })
      .from(channels)
      .where(
        and(
          eq(channels.workspaceId, wid),
          inArray(channels.type, ['public', 'private']),
          isNull(channels.archivedAt),
          sql`(${channels.type} = 'public' OR ${mine})`,
          sql`${channels.name} ILIKE ${pattern}`,
        ),
      )
      .orderBy(sql`(${channels.name} ILIKE ${prefix}) DESC`, channels.name)
      .limit(q.limit);

    const people = await this.db
      .select({ u: users })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(
        and(
          eq(workspaceMembers.workspaceId, wid),
          eq(workspaceMembers.status, 'active'),
          or(
            sql`${users.name} ILIKE ${pattern}`,
            sql`${users.displayName} ILIKE ${pattern}`,
            sql`${users.email}::text ILIKE ${pattern}`,
          ),
        ),
      )
      .orderBy(
        sql`(COALESCE(${users.displayName}, ${users.name}) ILIKE ${prefix}) DESC`,
        users.name,
      )
      .limit(q.limit);

    // 사람과의 1:1 DM, 이름이 맞는 그룹 DM (내가 멤버인 것만)
    const myDms = await this.db
      .select({ c: channels })
      .from(channelMembers)
      .innerJoin(channels, eq(channels.id, channelMembers.channelId))
      .where(
        and(
          eq(channelMembers.workspaceId, wid),
          eq(channelMembers.userId, a.userId),
          isNull(channelMembers.leftAt),
          inArray(channels.type, ['dm', 'group_dm']),
        ),
      );
    const dmByKey = new Map(myDms.map((d) => [d.c.dmKey, d.c]));
    const groupIds = myDms.filter((d) => d.c.type === 'group_dm').map((d) => d.c.id);
    const groupMembers = await dmMemberMap(this.db, wid, groupIds);
    const peopleIds = new Set(people.map((p) => p.u.id));
    const matchedGroups = myDms
      .filter((d) => d.c.type === 'group_dm')
      .filter((d) =>
        (groupMembers.get(d.c.id) ?? []).some((u) => u !== a.userId && peopleIds.has(u)),
      );

    const items: QuickSwitchItem[] = [
      ...chans.map((r) => ({
        kind: 'channel' as const,
        channel: toChannelDto(r.c),
        joined: r.joined,
      })),
      ...people.map((p) => {
        const dm = dmByKey.get(dmKeyOf(p.u.id === a.userId ? [a.userId] : [a.userId, p.u.id]));
        return { kind: 'user' as const, user: toUserDto(p.u), dmChannelId: dm?.id ?? null };
      }),
      ...matchedGroups.map((g) => ({
        kind: 'channel' as const,
        channel: toChannelDto(g.c, groupMembers.get(g.c.id) ?? []),
        joined: true,
      })),
    ];
    return { items: items.slice(0, q.limit) };
  }
}
