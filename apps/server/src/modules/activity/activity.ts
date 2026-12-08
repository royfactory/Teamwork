import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { activities, channels, messages, type Database } from '@weave/db';
import {
  ListActivityQuery,
  MarkActivityReadBody,
  type ActivityKind,
  type ActivityReadStateDto,
  type ListActivityResponse,
} from '@weave/shared';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Actor } from '../../common/auth/context.js';
import { CurrentActor } from '../../common/auth/decorators.js';
import { UUID, WorkspaceGuard } from '../../common/auth/workspace.guard.js';
import { DomainError } from '../../common/errors/domain-error.js';
import { DB } from '../../common/infra/tokens.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { Publisher } from '../../realtime/publisher/publisher.js';
import { activityReadable, toActivityDto, unreadActivityCounts } from './activity.repo.js';

const KINDS: Record<string, ActivityKind[] | null> = {
  all: null,
  mentions: ['mention', 'channel_mention'],
  reactions: ['reaction'],
  threads: ['thread_reply'],
};

/** 커서 = "{created_at 원문(마이크로초)}|{id}" (JS Date는 밀리초라 경계가 어긋난다) */
const encodeCursor = (at: string, id: string) => Buffer.from(`${at}|${id}`).toString('base64url');
function decodeCursor(c: string) {
  const [at, id] = Buffer.from(c, 'base64url').toString().split('|');
  return id && UUID.test(id) && at && !Number.isNaN(Date.parse(at)) ? { at, id } : null;
}

@Injectable()
export class ActivityService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(Publisher) private readonly publisher: Publisher,
  ) {}

  /**
   * NOTI-02 최신순 목록. 지금 접근할 수 없는 대화방(나간 비공개 채널 등)의 항목은 빼고,
   * 지워진 원문은 placeholder로 준다
   */
  async list(
    actor: Actor,
    q: { filter: string; cursor?: string | undefined; limit: number },
  ): Promise<ListActivityResponse> {
    const wid = actor.workspaceId;
    const kinds = KINDS[q.filter] ?? null;
    const cur = q.cursor ? decodeCursor(q.cursor) : null;
    if (q.cursor && !cur) throw new DomainError('VALIDATION_FAILED', '커서가 올바르지 않습니다');
    const rows = await this.db
      .select({ a: activities, m: messages, at: sql<string>`${activities.createdAt}::text` })
      .from(activities)
      .innerJoin(
        messages,
        and(eq(messages.id, activities.messageId), eq(messages.workspaceId, wid)),
      )
      .innerJoin(channels, and(eq(channels.id, messages.channelId), eq(channels.workspaceId, wid)))
      .where(
        and(
          eq(activities.workspaceId, wid),
          eq(activities.userId, actor.userId),
          kinds ? inArray(activities.kind, kinds) : undefined,
          activityReadable(wid),
          cur
            ? sql`(${activities.createdAt}, ${activities.id}) < (${cur.at}::timestamptz, ${cur.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(activities.createdAt), desc(activities.id))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((r) => toActivityDto(r.a, r.m)),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.at, last.a.id) : null,
      unreadCount:
        (await unreadActivityCounts(this.db, wid, [actor.userId])).get(actor.userId) ?? 0,
    };
  }

  /** NOTI-02 읽음 (일부 또는 전부). 실제로 바뀐 게 있을 때만 activity.read를 낸다 */
  async read(actor: Actor, body: MarkActivityReadBody): Promise<ActivityReadStateDto> {
    const wid = actor.workspaceId;
    const { result } = await this.publisher.run(async (tx, events) => {
      const ids = 'ids' in body ? body.ids : null;
      const changed = await tx
        .update(activities)
        .set({ readAt: new Date() })
        .where(
          and(
            eq(activities.workspaceId, wid),
            eq(activities.userId, actor.userId),
            isNull(activities.readAt),
            ids ? inArray(activities.id, ids) : undefined,
          ),
        )
        .returning({ id: activities.id });
      const state: ActivityReadStateDto = {
        ids: ids ? changed.map((c) => c.id) : null,
        unreadCount: (await unreadActivityCounts(tx, wid, [actor.userId])).get(actor.userId) ?? 0,
      };
      if (changed.length > 0)
        events.emit(wid, 'activity.read', { kind: 'user', userId: actor.userId }, state);
      return state;
    });
    return result;
  }
}

@Controller('workspaces/:wid/activity')
@UseGuards(WorkspaceGuard)
export class ActivityController {
  constructor(@Inject(ActivityService) private readonly activity: ActivityService) {}

  @Get()
  list(
    @CurrentActor() a: Actor,
    @Query(new ZodPipe(ListActivityQuery)) q: ReturnType<typeof ListActivityQuery.parse>,
  ): Promise<ListActivityResponse> {
    return this.activity.list(a, q);
  }

  @Post('read')
  @HttpCode(200)
  read(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(MarkActivityReadBody)) body: MarkActivityReadBody,
  ): Promise<ActivityReadStateDto> {
    return this.activity.read(a, body);
  }
}
