import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { files, users, type Database } from '@weave/db';
import type { StorageProvider } from '@weave/providers';
import {
  AVATAR_SIZES,
  CompleteAvatarBody,
  LIMITS,
  PrepareAvatarBody,
  TIMINGS,
  type MeDto,
  type PrepareAvatarResponse,
} from '@weave/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { uuidv7 } from 'uuidv7';
import type { AuthUser } from '../../common/auth/context.js';
import { CurrentUser, Public } from '../../common/auth/decorators.js';
import { UUID } from '../../common/auth/workspace.guard.js';
import { DomainError, notFound } from '../../common/errors/domain-error.js';
import type { Connections } from '../../common/infra/connections.js';
import { CONNECTIONS, DB, STORAGE } from '../../common/infra/tokens.js';
import { limitWrite, rateLimit } from '../../common/rate-limit/rate-limit.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import type { AvatarProcessJob } from '../../jobs/files.js';
import { Publisher } from '../../realtime/publisher/publisher.js';
import { promoteUpload, uploadKeyOf } from '../files/file.repo.js';
import { verifyAvatarSig } from './avatar-url.js';
import { emitUserUpdated } from './timezone.js';
import { toMeDto } from './user.mapper.js';

/** AUTH-06 아바타 (사용자 단위: 파일 행에 workspace가 없다) */
@Controller()
export class AvatarController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    @Inject(Publisher) private readonly publisher: Publisher,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  @Post('me/avatar')
  async prepare(
    @CurrentUser() me: AuthUser,
    @Body(new ZodPipe(PrepareAvatarBody)) body: PrepareAvatarBody,
  ): Promise<PrepareAvatarResponse> {
    await limitWrite(this.conn.redis, 'avatar', me.userId);
    const id = uuidv7();
    const key = `users/${me.userId}/avatar/originals/${id}`;
    await this.db.insert(files).values({
      id,
      workspaceId: null,
      uploaderId: me.userId,
      name: 'avatar',
      mimeDeclared: body.mime,
      size: body.size,
      storageKey: key,
      status: 'pending',
      purpose: 'avatar',
    });
    const up = await this.storage.createUploadUrl(
      uploadKeyOf({ id, workspaceId: null, uploaderId: me.userId, purpose: 'avatar' }),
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

  /** 업로드 확인 → Worker가 정사각형 32/72/192를 만든 뒤 user.updated. 응답의 아바타는 아직 이전 값일 수 있다 */
  @Post('me/avatar/complete')
  @HttpCode(200)
  async complete(
    @CurrentUser() me: AuthUser,
    @Body(new ZodPipe(CompleteAvatarBody)) body: CompleteAvatarBody,
  ): Promise<MeDto> {
    const [f] = await this.db
      .select()
      .from(files)
      .where(
        and(
          eq(files.id, body.uploadId),
          eq(files.uploaderId, me.userId),
          eq(files.purpose, 'avatar'),
          isNull(files.deletedAt),
        ),
      );
    if (!f) throw notFound();
    if (f.status === 'pending') {
      if (f.size > LIMITS.avatarMaxSizeMb * 1024 * 1024 || !(await promoteUpload(this.storage, f)))
        throw new DomainError('FILE_UPLOAD_INCOMPLETE', '업로드가 끝나지 않았거나 크기가 다릅니다');
      await this.publisher.run(async (tx, events) => {
        const [row] = await tx
          .update(files)
          .set({ status: 'processing' })
          .where(and(eq(files.id, f.id), eq(files.status, 'pending')))
          .returning();
        if (row)
          events.job(null, 'avatar.process', {
            fileId: f.id,
            userId: me.userId,
          } satisfies AvatarProcessJob);
      });
    }
    const [u] = await this.db.select().from(users).where(eq(users.id, me.userId));
    return toMeDto(u!);
  }

  @Delete('me/avatar')
  async remove(@CurrentUser() me: AuthUser): Promise<MeDto> {
    await limitWrite(this.conn.redis, 'avatar', me.userId);
    const { result } = await this.publisher.run(async (tx, events) => {
      const [old] = await tx.select().from(users).where(eq(users.id, me.userId)).for('update');
      if (!old) throw new DomainError('UNAUTHENTICATED');
      const [u] = await tx
        .update(users)
        .set({
          avatarKey: null,
          avatarVersion: sql`${users.avatarVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, me.userId))
        .returning();
      if (old.avatarKey) {
        await this.storage.delete(AVATAR_SIZES.map((s) => `${old.avatarKey}/${s}.webp`));
        await emitUserUpdated(tx, events, u!);
      }
      return u!;
    });
    return toMeDto(result);
  }

  /**
   * 서명된 아바타 이미지 (로그인 없이 `<img>`로 읽는다). 버전이 경로에 있으므로 오래 캐시해도 된다.
   * 서명이 틀리거나 지금 버전이 아니면 404
   */
  @Public()
  @Get('avatars/:uid/:version/:file')
  async serve(
    @Param('uid') uid: string,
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
      !UUID.test(uid) ||
      !Number.isInteger(v) ||
      !(AVATAR_SIZES as readonly number[]).includes(size) ||
      !sig ||
      !verifyAvatarSig(uid, v, size, Number(exp), sig)
    )
      throw notFound();
    const [u] = await this.db
      .select({ key: users.avatarKey, version: users.avatarVersion })
      .from(users)
      .where(eq(users.id, uid));
    if (!u?.key || u.version !== v) throw notFound();
    const body = await this.storage.get(`${u.key}/${size}.webp`).catch(() => null);
    if (!body) throw notFound();
    await reply
      .header('content-type', 'image/webp')
      // URL에 만료가 있으므로 그때까지만 캐시한다 (같은 날 같은 URL)
      .header(
        'cache-control',
        `private, max-age=${Math.max(0, Number(exp) - Math.floor(Date.now() / 1000))}, immutable`,
      )
      .header('x-content-type-options', 'nosniff')
      // 서명이 권한이다: 웹이 다른 사이트(프록시)에서 떠 있어도 <img>로 읽을 수 있게
      .header('cross-origin-resource-policy', 'cross-origin')
      .send(body);
  }
}
