import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { files, workspaces, type Database } from '@weave/db';
import type { StorageProvider } from '@weave/providers';
import {
  AVATAR_SIZES,
  CompleteWorkspaceIconBody,
  LIMITS,
  ListMembersQuery,
  PrepareWorkspaceIconBody,
  TIMINGS,
  TransferOwnershipBody,
  UpdateMemberBody,
  UpdateWorkspaceBody,
  WORKSPACE_SLUG,
  type AdminMemberDto,
  type ListMembersResponse,
  type PrepareWorkspaceIconResponse,
  type ResolveSlugResponse,
  type WorkspaceDetailDto,
} from '@weave/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { uuidv7 } from 'uuidv7';
import type { Actor, AuthUser } from '../../common/auth/context.js';
import { CurrentActor, CurrentUser, Public } from '../../common/auth/decorators.js';
import { UUID, WorkspaceGuard } from '../../common/auth/workspace.guard.js';
import { DomainError, notFound } from '../../common/errors/domain-error.js';
import type { Connections } from '../../common/infra/connections.js';
import { CONNECTIONS, DB, STORAGE } from '../../common/infra/tokens.js';
import { can } from '../../common/permission/policy.js';
import { limitWrite, rateLimit } from '../../common/rate-limit/rate-limit.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import type { WorkspaceIconProcessJob } from '../../jobs/files.js';
import { Publisher } from '../../realtime/publisher/publisher.js';
import { promoteUpload, uploadKeyOf } from '../files/file.repo.js';
import { verifyWorkspaceIconSig } from '../users/avatar-url.js';
import { toWorkspaceDetailDto, toWorkspaceInfoDto } from './workspace.mapper.js';
import { WorkspaceAdminService } from './workspace-admin.service.js';

/** WS-05/06, ADM-01/02 (04 §6.2). 모든 경로: 인증 → 워크스페이스 활성 멤버(WorkspaceGuard) → can() */
@Controller('workspaces')
export class WorkspaceAdminController {
  constructor(
    @Inject(WorkspaceAdminService) private readonly service: WorkspaceAdminService,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  /** WS-05 slug → 워크스페이스 (이전 slug는 30일 동안 redirected). 활성 멤버가 아니면 404 */
  @Get('by-slug/:slug')
  async bySlug(
    @CurrentUser() me: AuthUser,
    @Param('slug') slug: string,
  ): Promise<ResolveSlugResponse> {
    if (!WORKSPACE_SLUG.test(slug.toLowerCase())) throw notFound();
    await limitWrite(this.conn.redis, 'slug-resolve', me.userId);
    return this.service.resolveSlug(me, slug);
  }

  @Get(':wid')
  @UseGuards(WorkspaceGuard)
  get(@CurrentActor() a: Actor): Promise<WorkspaceDetailDto> {
    return this.service.get(a);
  }

  @Patch(':wid')
  @UseGuards(WorkspaceGuard)
  async update(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(UpdateWorkspaceBody)) body: ReturnType<typeof UpdateWorkspaceBody.parse>,
  ): Promise<WorkspaceDetailDto> {
    await limitWrite(this.conn.redis, 'workspace-settings', a.userId);
    return this.service.update(a, body);
  }

  @Get(':wid/members')
  @UseGuards(WorkspaceGuard)
  members(
    @CurrentActor() a: Actor,
    @Query(new ZodPipe(ListMembersQuery)) q: ReturnType<typeof ListMembersQuery.parse>,
  ): Promise<ListMembersResponse> {
    return this.service.listMembers(a, q);
  }

  @Patch(':wid/members/:uid')
  @UseGuards(WorkspaceGuard)
  async updateMember(
    @CurrentActor() a: Actor,
    @Param('uid', ParseUUIDPipe) uid: string,
    @Body(new ZodPipe(UpdateMemberBody)) body: UpdateMemberBody,
  ): Promise<AdminMemberDto> {
    await limitWrite(this.conn.redis, 'member-admin', a.userId);
    return this.service.updateMember(a, uid, body);
  }

  @Post(':wid/transfer-ownership')
  @HttpCode(200)
  @UseGuards(WorkspaceGuard)
  async transfer(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(TransferOwnershipBody)) body: TransferOwnershipBody,
  ): Promise<WorkspaceDetailDto> {
    await limitWrite(this.conn.redis, 'member-admin', a.userId);
    return this.service.transferOwnership(a, body);
  }

  @Post(':wid/leave')
  @HttpCode(204)
  @UseGuards(WorkspaceGuard)
  async leave(@CurrentActor() a: Actor): Promise<void> {
    await this.service.leave(a);
  }
}

/** WS-05 워크스페이스 아이콘 (아바타와 같은 흐름: Presigned PUT → complete → Worker가 정사각형 32/72/192) */
@Controller()
export class WorkspaceIconController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    @Inject(Publisher) private readonly publisher: Publisher,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  private assertAdmin(a: Actor) {
    if (!can(a, 'workspace.update_settings')) throw new DomainError('FORBIDDEN');
  }

  @Post('workspaces/:wid/icon')
  @UseGuards(WorkspaceGuard)
  async prepare(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(PrepareWorkspaceIconBody)) body: PrepareWorkspaceIconBody,
  ): Promise<PrepareWorkspaceIconResponse> {
    this.assertAdmin(a);
    await limitWrite(this.conn.redis, 'avatar', a.userId);
    const id = uuidv7();
    const row = {
      id,
      workspaceId: a.workspaceId,
      uploaderId: a.userId,
      purpose: 'workspace_icon' as const,
    };
    await this.db.insert(files).values({
      ...row,
      name: 'workspace-icon',
      mimeDeclared: body.mime,
      size: body.size,
      storageKey: `ws/${a.workspaceId}/icon/originals/${id}`,
      status: 'pending',
    });
    const up = await this.storage.createUploadUrl(
      uploadKeyOf(row),
      body.mime,
      body.size,
      TIMINGS.uploadUrlTtlMs / 1000,
    );
    return {
      uploadId: id,
      upload: {
        method: 'PUT',
        url: up.url,
        headers: up.headers,
        expiresAt: up.expiresAt.toISOString(),
      },
    };
  }

  /** 업로드 확인 → Worker 처리 → workspace.updated. 응답의 아이콘은 아직 이전 값일 수 있다 */
  @Post('workspaces/:wid/icon/complete')
  @HttpCode(200)
  @UseGuards(WorkspaceGuard)
  async complete(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(CompleteWorkspaceIconBody)) body: CompleteWorkspaceIconBody,
  ): Promise<WorkspaceDetailDto> {
    this.assertAdmin(a);
    const [f] = await this.db
      .select()
      .from(files)
      .where(
        and(
          eq(files.workspaceId, a.workspaceId),
          eq(files.id, body.uploadId),
          eq(files.uploaderId, a.userId),
          eq(files.purpose, 'workspace_icon'),
          isNull(files.deletedAt),
        ),
      );
    if (!f) throw notFound();
    if (f.status === 'pending') {
      if (
        f.size > LIMITS.workspaceIconMaxSizeMb * 1024 * 1024 ||
        !(await promoteUpload(this.storage, f))
      )
        throw new DomainError('FILE_UPLOAD_INCOMPLETE', '업로드가 끝나지 않았거나 크기가 다릅니다');
      await this.publisher.run(async (tx, events) => {
        const [row] = await tx
          .update(files)
          .set({ status: 'processing' })
          .where(and(eq(files.id, f.id), eq(files.status, 'pending')))
          .returning();
        if (row)
          events.job(a.workspaceId, 'workspace_icon.process', {
            fileId: f.id,
          } satisfies WorkspaceIconProcessJob);
      });
    }
    const [w] = await this.db.select().from(workspaces).where(eq(workspaces.id, a.workspaceId));
    return toWorkspaceDetailDto(w!, a.role);
  }

  @Delete('workspaces/:wid/icon')
  @UseGuards(WorkspaceGuard)
  async remove(@CurrentActor() a: Actor): Promise<WorkspaceDetailDto> {
    this.assertAdmin(a);
    await limitWrite(this.conn.redis, 'avatar', a.userId);
    const { result } = await this.publisher.run(async (tx, events) => {
      const [old] = await tx
        .select()
        .from(workspaces)
        .where(eq(workspaces.id, a.workspaceId))
        .for('update');
      if (!old) throw notFound();
      if (!old.iconKey) return old;
      const [w] = await tx
        .update(workspaces)
        .set({
          iconKey: null,
          iconVersion: sql`${workspaces.iconVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(workspaces.id, a.workspaceId))
        .returning();
      await this.storage.delete(AVATAR_SIZES.map((s) => `${old.iconKey}/${s}.webp`));
      events.emit(
        a.workspaceId,
        'workspace.updated',
        { kind: 'workspace' },
        {
          workspace: toWorkspaceInfoDto(w!),
        },
      );
      return w!;
    });
    return toWorkspaceDetailDto(result, a.role);
  }

  /** 서명된 아이콘 이미지 (로그인 없이 `<img>`). 서명이 틀리거나 지금 버전이 아니면 404 */
  @Public()
  @Get('workspace-icons/:wid/:version/:file')
  async serve(
    @Param('wid') wid: string,
    @Param('version') version: string,
    @Param('file') file: string,
    @Query('sig') sig: string | undefined,
    @Query('exp') exp: string | undefined,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    await rateLimit(this.conn.redis, 'avatar-get', req.ip, 600, 60);
    const size = Number(/^(\d+)\.webp$/.exec(file)?.[1]);
    const v = Number(version);
    if (
      !UUID.test(wid) ||
      !Number.isInteger(v) ||
      !(AVATAR_SIZES as readonly number[]).includes(size) ||
      !sig ||
      !verifyWorkspaceIconSig(wid, v, size, Number(exp), sig)
    )
      throw notFound();
    const [w] = await this.db
      .select({ key: workspaces.iconKey, version: workspaces.iconVersion })
      .from(workspaces)
      .where(eq(workspaces.id, wid));
    if (!w?.key || w.version !== v) throw notFound();
    const body = await this.storage.get(`${w.key}/${size}.webp`).catch(() => null);
    if (!body) throw notFound();
    await reply
      .header('content-type', 'image/webp')
      .header(
        'cache-control',
        `private, max-age=${Math.max(0, Number(exp) - Math.floor(Date.now() / 1000))}, immutable`,
      )
      .header('x-content-type-options', 'nosniff')
      .header('cross-origin-resource-policy', 'cross-origin')
      .send(body);
  }
}
