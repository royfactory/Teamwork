import { Body, Controller, Delete, Get, Inject, Patch, Put } from '@nestjs/common';
import { users, type Database } from '@weave/db';
import {
  SetPresenceBody,
  SetStatusBody,
  UpdateMeBody,
  type MeDto,
  type PresenceDto,
} from '@weave/shared';
import { eq, sql } from 'drizzle-orm';
import { CurrentUser } from '../../common/auth/decorators.js';
import type { AuthUser } from '../../common/auth/context.js';
import { DomainError } from '../../common/errors/domain-error.js';
import type { Connections } from '../../common/infra/connections.js';
import { CONNECTIONS, DB } from '../../common/infra/tokens.js';
import { limitWrite } from '../../common/rate-limit/rate-limit.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { readPresence, setManualAway, signalPresence } from '../../realtime/presence/presence.js';
import { Publisher } from '../../realtime/publisher/publisher.js';
import {
  emitMeUpdated,
  emitUserUpdated,
  isValidTimezone,
  TIMEZONE_MANUAL_KEY,
} from './timezone.js';
import { toMeDto } from './user.mapper.js';

@Controller('me')
export class MeController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(Publisher) private readonly publisher: Publisher,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  @Get()
  async get(@CurrentUser() me: AuthUser): Promise<MeDto> {
    const [u] = await this.db.select().from(users).where(eq(users.id, me.userId));
    if (!u) throw new DomainError('UNAUTHENTICATED');
    return toMeDto(u);
  }

  /**
   * AUTH-06 프로필 편집 → 같은 워크스페이스 멤버에게 실시간 반영 (user.updated).
   * UX-07 locale은 본인 전용: 값이 바뀌면 본인의 다른 기기에만 me.updated. locale만 바꾸면 user.updated는 내지 않는다
   */
  @Patch()
  async update(
    @CurrentUser() me: AuthUser,
    @Body(new ZodPipe(UpdateMeBody)) body: UpdateMeBody,
  ): Promise<MeDto> {
    await limitWrite(this.conn.redis, 'me-update', me.userId);
    if (body.timezone !== undefined && !isValidTimezone(body.timezone)) {
      throw new DomainError('VALIDATION_FAILED', '알 수 없는 시간대입니다');
    }
    const profileChanged = Object.keys(body).some((k) => k !== 'locale');
    const { result } = await this.publisher.run(async (tx, events) => {
      const [before] =
        body.locale !== undefined
          ? await tx
              .select({ locale: users.locale })
              .from(users)
              .where(eq(users.id, me.userId))
              .for('update')
          : [];
      const [u] = await tx
        .update(users)
        .set({
          ...body,
          ...(body.displayName === '' ? { displayName: null } : {}),
          // AUTH-06 직접 고른 시간대는 이후 로그인 때 브라우저 시간대로 덮어쓰지 않는다
          ...(body.timezone !== undefined
            ? {
                preferences: sql`${users.preferences} || jsonb_build_object(${TIMEZONE_MANUAL_KEY}::text, true)`,
              }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, me.userId))
        .returning();
      if (!u) throw new DomainError('UNAUTHENTICATED');
      if (profileChanged) await emitUserUpdated(tx, events, u);
      if (before && before.locale !== u.locale) await emitMeUpdated(tx, events, u);
      return u;
    });
    return toMeDto(result);
  }

  /** PRES-03 상태 메시지. 만료 시각은 클라이언트가 사용자 시간대로 계산해서 보낸다 */
  @Put('status')
  async setStatus(
    @CurrentUser() me: AuthUser,
    @Body(new ZodPipe(SetStatusBody)) body: SetStatusBody,
  ): Promise<MeDto> {
    await limitWrite(this.conn.redis, 'presence-update', me.userId);
    if (body.expiresAt && new Date(body.expiresAt).getTime() <= Date.now())
      throw new DomainError('VALIDATION_FAILED', '만료 시각이 이미 지났습니다');
    return this.writeStatus(me.userId, {
      statusEmoji: body.emoji,
      statusText: body.text || null,
      statusExpiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
    });
  }

  @Delete('status')
  async clearStatus(@CurrentUser() me: AuthUser): Promise<MeDto> {
    await limitWrite(this.conn.redis, 'presence-update', me.userId);
    return this.writeStatus(me.userId, {
      statusEmoji: null,
      statusText: null,
      statusExpiresAt: null,
    });
  }

  private async writeStatus(
    userId: string,
    v: { statusEmoji: string | null; statusText: string | null; statusExpiresAt: Date | null },
  ): Promise<MeDto> {
    const { result } = await this.publisher.run(async (tx, events) => {
      const [u] = await tx
        .update(users)
        .set({ ...v, updatedAt: new Date() })
        .where(eq(users.id, userId))
        .returning();
      if (!u) throw new DomainError('UNAUTHENTICATED');
      await emitUserUpdated(tx, events, u);
      return u;
    });
    return toMeDto(result);
  }

  /** PRES-01 수동 자리비움 / 자동으로 되돌리기 */
  @Put('presence')
  async setPresence(
    @CurrentUser() me: AuthUser,
    @Body(new ZodPipe(SetPresenceBody)) body: SetPresenceBody,
  ): Promise<PresenceDto> {
    await limitWrite(this.conn.redis, 'presence-update', me.userId);
    const away = body.manual === 'away';
    await this.db
      .update(users)
      .set({ presenceManual: away ? 'away' : null, updatedAt: new Date() })
      .where(eq(users.id, me.userId));
    await setManualAway(this.conn.redis, me.userId, away);
    await signalPresence(this.conn.redis, me.userId);
    const p = (await readPresence(this.conn.redis, [me.userId])).get(me.userId)!;
    return { userId: me.userId, presence: p.presence, manualAway: p.manualAway };
  }
}
