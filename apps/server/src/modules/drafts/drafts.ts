import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Inject,
  Injectable,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { channelMembers, drafts, messages, type Database } from '@weave/db';
import { DeleteDraftQuery, Doc, LIMITS, PutDraftBody, type DraftDto } from '@weave/shared';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Actor } from '../../common/auth/context.js';
import { CurrentActor } from '../../common/auth/decorators.js';
import { WorkspaceGuard } from '../../common/auth/workspace.guard.js';
import type { DbOrTx } from '../../common/db/tx.js';
import { DomainError, notFound } from '../../common/errors/domain-error.js';
import type { Connections } from '../../common/infra/connections.js';
import { CONNECTIONS, DB } from '../../common/infra/tokens.js';
import { limitWrite } from '../../common/rate-limit/rate-limit.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { Publisher } from '../../realtime/publisher/publisher.js';
import { requireReadable } from '../channels/channel.repo.js';
import { clearDraft } from '../messages/message.writer.js';

type DraftRow = typeof drafts.$inferSelect;
const toDraftDto = (d: DraftRow): DraftDto | null => {
  const doc = Doc.safeParse(d.contentJson);
  return doc.success
    ? {
        channelId: d.channelId,
        threadRootId: d.threadRootId,
        contentJson: doc.data,
        updatedAt: d.updatedAt.toISOString(),
      }
    : null;
};

/** MSG-10 bootstrap: 내가 아직 참여 중인 대화방의 임시 저장, 최근 수정순 최대 200개 */
export async function myDrafts(db: DbOrTx, wid: string, uid: string): Promise<DraftDto[]> {
  const rows = await db
    .select({ d: drafts })
    .from(drafts)
    .innerJoin(
      channelMembers,
      and(
        eq(channelMembers.workspaceId, wid),
        eq(channelMembers.channelId, drafts.channelId),
        eq(channelMembers.userId, uid),
        isNull(channelMembers.leftAt),
      ),
    )
    .where(and(eq(drafts.workspaceId, wid), eq(drafts.userId, uid)))
    .orderBy(desc(drafts.updatedAt))
    .limit(LIMITS.draftsBootstrapMax);
  return rows.flatMap((r) => toDraftDto(r.d) ?? []);
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

@Injectable()
export class DraftsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(Publisher) private readonly publisher: Publisher,
  ) {}

  /** 입력창이 있는 곳에만 저장한다: 대화방 멤버, 스레드면 같은 대화방의 루트 */
  private async check(actor: Actor, cid: string, threadRootId: string | null) {
    const { member } = await requireReadable(this.db, actor.workspaceId, cid, actor.userId);
    if (!member) throw new DomainError('FORBIDDEN', '채널에 참여해야 입력할 수 있습니다');
    if (threadRootId) {
      const [root] = await this.db
        .select({ channelId: messages.channelId, threadRootId: messages.threadRootId })
        .from(messages)
        .where(and(eq(messages.workspaceId, actor.workspaceId), eq(messages.id, threadRootId)));
      if (!root || root.channelId !== cid || root.threadRootId) throw notFound();
    }
  }

  async put(actor: Actor, cid: string, body: PutDraftBody): Promise<DraftDto> {
    const rootId = body.threadRootId ?? null;
    await this.check(actor, cid, rootId);
    const wid = actor.workspaceId;
    const { result } = await this.publisher.run(async (tx, events) => {
      const rows = await tx.execute<{
        user_id: string;
        channel_id: string;
        thread_root_id: string | null;
        workspace_id: string;
        content_json: unknown;
        updated_at: Date;
      }>(sql`
        INSERT INTO drafts (user_id, channel_id, thread_root_id, workspace_id, content_json, updated_at)
        VALUES (${actor.userId}, ${cid}, ${rootId}, ${wid}, ${JSON.stringify(body.contentJson)}::jsonb, now())
        ON CONFLICT (user_id, channel_id, COALESCE(thread_root_id, ${ZERO_UUID}::uuid))
        DO UPDATE SET content_json = excluded.content_json, updated_at = now()
        RETURNING *`);
      const r = rows.rows[0]!;
      const dto: DraftDto = {
        channelId: r.channel_id,
        threadRootId: r.thread_root_id,
        contentJson: body.contentJson,
        updatedAt: new Date(r.updated_at).toISOString(),
      };
      events.emit(
        wid,
        'draft.updated',
        { kind: 'user', userId: actor.userId },
        { channelId: cid, threadRootId: rootId, draft: dto },
      );
      return dto;
    });
    return result;
  }

  async remove(actor: Actor, cid: string, threadRootId: string | null): Promise<void> {
    await requireReadable(this.db, actor.workspaceId, cid, actor.userId);
    await this.publisher.run((tx, events) =>
      clearDraft(tx, events, actor.workspaceId, actor.userId, cid, threadRootId),
    );
  }
}

@Controller('workspaces/:wid/channels/:cid/draft')
@UseGuards(WorkspaceGuard)
export class DraftsController {
  constructor(
    @Inject(DraftsService) private readonly drafts: DraftsService,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  /** MSG-10 임시 저장 */
  @Put()
  async put(
    @CurrentActor() a: Actor,
    @Param('cid', ParseUUIDPipe) cid: string,
    @Body(new ZodPipe(PutDraftBody)) body: PutDraftBody,
  ): Promise<DraftDto> {
    await limitWrite(this.conn.redis, 'draft', a.userId);
    return this.drafts.put(a, cid, body);
  }

  @Delete()
  @HttpCode(204)
  async remove(
    @CurrentActor() a: Actor,
    @Param('cid', ParseUUIDPipe) cid: string,
    @Query(new ZodPipe(DeleteDraftQuery)) q: ReturnType<typeof DeleteDraftQuery.parse>,
  ): Promise<void> {
    await limitWrite(this.conn.redis, 'draft', a.userId);
    await this.drafts.remove(a, cid, q.threadRootId ?? null);
  }
}
