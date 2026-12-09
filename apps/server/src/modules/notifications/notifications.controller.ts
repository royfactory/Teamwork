import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { pushSubscriptions, users, workspaceMembers, workspaces, type Database } from '@weave/db';
import {
  DeletePushSubscriptionBody,
  EmailUnsubscribeBody,
  LIMITS,
  PushSubscriptionBody,
  SetDndBody,
  SetDndScheduleBody,
  UpdateNotificationPrefsBody,
  UpdateUserPreferencesBody,
  type DndDto,
  type EmailUnsubscribeResponse,
  type NotificationPrefsDto,
  type PushSubscriptionDto,
  type UserPreferencesDto,
  type VapidKeyResponse,
} from '@weave/shared';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { Actor, AuthUser } from '../../common/auth/context.js';
import { CurrentActor, CurrentUser, Public } from '../../common/auth/decorators.js';
import { WorkspaceGuard } from '../../common/auth/workspace.guard.js';
import type { DbOrTx } from '../../common/db/tx.js';
import { DomainError, notFound } from '../../common/errors/domain-error.js';
import type { Connections } from '../../common/infra/connections.js';
import type { PushProvider } from '@weave/providers';
import { CONFIG, CONNECTIONS, DB, PUSH } from '../../common/infra/tokens.js';
import { limitWrite, rateLimit } from '../../common/rate-limit/rate-limit.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import type { Config } from '../../config.js';
import { Publisher } from '../../realtime/publisher/publisher.js';
import { emitUserUpdated } from '../users/timezone.js';
import { scheduleOf } from '../users/user.mapper.js';
import { dndActiveUntil } from './dnd.js';
import { verifyUnsubscribeToken } from './unsubscribe.js';

type MemberRow = typeof workspaceMembers.$inferSelect;
export const toNotificationPrefs = (m: MemberRow): NotificationPrefsDto => ({
  notifyDefault: m.notifyDefault as NotificationPrefsDto['notifyDefault'],
  notifyThreads: m.notifyThreads as NotificationPrefsDto['notifyThreads'],
  keywords: m.notifyKeywords,
  emailNotify: m.emailNotify,
});

/** users.preferences의 알림 관련 키 (없으면 켜짐) */
export function userPrefs(raw: unknown): UserPreferencesDto {
  const p = (raw ?? {}) as Record<string, unknown>;
  return {
    notifySound: p.notifySound !== false,
    notifyShowPreview: p.notifyShowPreview !== false,
  };
}

async function dndOf(
  db: DbOrTx,
  uid: string,
): Promise<{ dto: DndDto; row: typeof users.$inferSelect }> {
  const [u] = await db.select().from(users).where(eq(users.id, uid));
  if (!u) throw new DomainError('UNAUTHENTICATED');
  const schedule = scheduleOf(u);
  return {
    row: u,
    dto: {
      manualUntil: u.dndUntil && u.dndUntil > new Date() ? u.dndUntil.toISOString() : null,
      schedule,
      activeUntil:
        dndActiveUntil(new Date(), u.dndUntil, schedule, u.timezone)?.toISOString() ?? null,
    },
  };
}

/** NOTI-03 워크스페이스별 알림 설정 */
@Controller('workspaces/:wid/me/notifications')
@UseGuards(WorkspaceGuard)
export class WorkspaceNotificationsController {
  constructor(@Inject(DB) private readonly db: Database) {}

  private async member(a: Actor) {
    const [m] = await this.db
      .select()
      .from(workspaceMembers)
      .where(
        and(eq(workspaceMembers.workspaceId, a.workspaceId), eq(workspaceMembers.userId, a.userId)),
      );
    if (!m) throw notFound();
    return m;
  }

  @Get()
  async get(@CurrentActor() a: Actor): Promise<NotificationPrefsDto> {
    return toNotificationPrefs(await this.member(a));
  }

  @Patch()
  async update(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(UpdateNotificationPrefsBody)) body: UpdateNotificationPrefsBody,
  ): Promise<NotificationPrefsDto> {
    const [m] = await this.db
      .update(workspaceMembers)
      .set({
        ...(body.notifyDefault ? { notifyDefault: body.notifyDefault } : {}),
        ...(body.notifyThreads ? { notifyThreads: body.notifyThreads } : {}),
        ...(body.keywords ? { notifyKeywords: body.keywords } : {}),
        ...(body.emailNotify !== undefined ? { emailNotify: body.emailNotify } : {}),
      })
      .where(
        and(eq(workspaceMembers.workspaceId, a.workspaceId), eq(workspaceMembers.userId, a.userId)),
      )
      .returning();
    if (!m) throw notFound();
    return toNotificationPrefs(m);
  }
}

/** NOTI-03/04/05 사용자 단위 설정 · 방해금지 · Web Push 구독 */
@Controller()
export class MeNotificationsController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(CONNECTIONS) private readonly conn: Connections,
    @Inject(Publisher) private readonly publisher: Publisher,
    @Inject(PUSH) private readonly push: PushProvider,
  ) {}

  @Get('me/preferences')
  async getPrefs(@CurrentUser() me: AuthUser): Promise<UserPreferencesDto> {
    const [u] = await this.db
      .select({ p: users.preferences })
      .from(users)
      .where(eq(users.id, me.userId));
    return userPrefs(u?.p);
  }

  @Patch('me/preferences')
  async updatePrefs(
    @CurrentUser() me: AuthUser,
    @Body(new ZodPipe(UpdateUserPreferencesBody)) body: UpdateUserPreferencesBody,
  ): Promise<UserPreferencesDto> {
    const [u] = await this.db
      .update(users)
      .set({
        preferences: sql`${users.preferences} || ${JSON.stringify(body)}::jsonb`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, me.userId))
      .returning({ p: users.preferences });
    return userPrefs(u?.p);
  }

  @Get('me/dnd')
  async getDnd(@CurrentUser() me: AuthUser): Promise<DndDto> {
    return (await dndOf(this.db, me.userId)).dto;
  }

  /** NOTI-05 수동 방해금지. 프리셋 끝 시각은 클라이언트가 내 시간대로 계산해 보낸다 */
  @Put('me/dnd')
  async setDnd(
    @CurrentUser() me: AuthUser,
    @Body(new ZodPipe(SetDndBody)) body: SetDndBody,
  ): Promise<DndDto> {
    await limitWrite(this.conn.redis, 'presence-update', me.userId);
    const until = new Date(body.until);
    if (until <= new Date())
      throw new DomainError('VALIDATION_FAILED', '끝 시각이 이미 지났습니다');
    if (until.getTime() - Date.now() > 366 * 24 * 3_600_000)
      throw new DomainError('VALIDATION_FAILED', '방해금지는 1년 안으로만 설정할 수 있습니다');
    return this.writeDnd(me.userId, { dndUntil: until });
  }

  @Delete('me/dnd')
  async clearDnd(@CurrentUser() me: AuthUser): Promise<DndDto> {
    await limitWrite(this.conn.redis, 'presence-update', me.userId);
    return this.writeDnd(me.userId, { dndUntil: null });
  }

  /** NOTI-05 요일별 스케줄 (내 시간대 기준), 전체 교체 */
  @Put('me/dnd/schedule')
  async setSchedule(
    @CurrentUser() me: AuthUser,
    @Body(new ZodPipe(SetDndScheduleBody)) body: SetDndScheduleBody,
  ): Promise<DndDto> {
    await limitWrite(this.conn.redis, 'presence-update', me.userId);
    const empty = !body.schedule || Object.keys(body.schedule).length === 0;
    return this.writeDnd(me.userId, { dndSchedule: empty ? null : body.schedule });
  }

  /** 바뀐 결과로 지금 방해금지 여부가 달라지면 같은 워크스페이스 멤버에게 user.updated (zzz 표시) */
  private async writeDnd(
    uid: string,
    set: Partial<Pick<typeof users.$inferInsert, 'dndUntil' | 'dndSchedule'>>,
  ): Promise<DndDto> {
    const { result } = await this.publisher.run(async (tx, events) => {
      const before = (await dndOf(tx, uid)).dto.activeUntil;
      const [u] = await tx
        .update(users)
        .set({ ...set, updatedAt: new Date() })
        .where(eq(users.id, uid))
        .returning();
      if (!u) throw new DomainError('UNAUTHENTICATED');
      const after = await dndOf(tx, uid);
      if (after.dto.activeUntil !== before) await emitUserUpdated(tx, events, u);
      await this.conn.redis.set(
        `dnd:last:${uid}`,
        after.dto.activeUntil ?? '',
        'EX',
        7 * 24 * 3600,
      );
      return after.dto;
    });
    return result;
  }

  @Get('push/vapid-public-key')
  vapid(): VapidKeyResponse {
    return { publicKey: this.config.WEAVE_PUSH_VAPID_PUBLIC_KEY };
  }

  /** NOTI-04 이 세션의 Web Push 구독 (같은 endpoint면 갱신). 사용자당 20개, 넘으면 오래된 것부터 지운다 */
  @Post('me/push-subscriptions')
  async subscribe(
    @CurrentUser() me: AuthUser,
    @Body(new ZodPipe(PushSubscriptionBody)) body: PushSubscriptionBody,
    @Req() req: FastifyRequest,
  ): Promise<PushSubscriptionDto> {
    await limitWrite(this.conn.redis, 'push-subscribe', me.userId);
    // SSRF 방지: 허용한 푸시 서비스 호스트·https·공인 주소만 (보낼 때도 다시 본다)
    const check = await this.push.validateEndpoint(body.endpoint);
    if (!check.ok)
      throw new DomainError('PUSH_SUBSCRIPTION_INVALID', '지원하지 않는 푸시 주소입니다', {
        reason: check.reason,
      });
    const ua = String(req.headers['user-agent'] ?? '').slice(0, 300) || null;
    // 같은 endpoint를 다른 사용자가 갖고 있으면(공용 PC에서 다른 계정으로 로그인) 그 행을 지우고 새로 등록한다.
    // 같은 사용자면 키·세션만 갱신한다
    const row = await this.db.transaction(async (tx) => {
      await tx
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.endpoint, body.endpoint),
            ne(pushSubscriptions.userId, me.userId),
          ),
        );
      const [r] = await tx
        .insert(pushSubscriptions)
        .values({
          userId: me.userId,
          sessionId: me.sessionId,
          endpoint: body.endpoint,
          p256dh: body.keys.p256dh,
          auth: body.keys.auth,
          userAgent: ua,
        })
        .onConflictDoUpdate({
          target: pushSubscriptions.endpoint,
          set: {
            sessionId: me.sessionId,
            p256dh: body.keys.p256dh,
            auth: body.keys.auth,
            userAgent: ua,
            failureCount: 0,
          },
        })
        .returning();
      return r!;
    });
    const all = await this.db
      .select({ id: pushSubscriptions.id })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, me.userId))
      .orderBy(asc(pushSubscriptions.createdAt));
    const excess = all.length - LIMITS.pushSubscriptionsPerUser;
    for (const old of all.slice(0, Math.max(0, excess)))
      if (old.id !== row!.id)
        await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, old.id));
    return { id: row.id, createdAt: row.createdAt.toISOString() };
  }

  @Delete('me/push-subscriptions')
  @HttpCode(204)
  async unsubscribe(
    @CurrentUser() me: AuthUser,
    @Body(new ZodPipe(DeletePushSubscriptionBody)) body: DeletePushSubscriptionBody,
  ): Promise<void> {
    await this.db
      .delete(pushSubscriptions)
      .where(
        and(eq(pushSubscriptions.userId, me.userId), eq(pushSubscriptions.endpoint, body.endpoint)),
      );
  }

  /** NOTI-06 메일 하단 링크의 수신 거부 (로그인 없이). 서명이 맞으면 그 워크스페이스의 이메일 알림만 끈다 */
  @Public()
  @Post('email/unsubscribe')
  @HttpCode(200)
  async emailUnsubscribe(
    @Body(new ZodPipe(EmailUnsubscribeBody)) body: EmailUnsubscribeBody,
    @Req() req: FastifyRequest,
  ): Promise<EmailUnsubscribeResponse> {
    await rateLimit(this.conn.redis, 'unsubscribe', req.ip, 30, 60);
    const t = verifyUnsubscribeToken(this.config.WEAVE_EMAIL_UNSUBSCRIBE_SECRET, body.token);
    if (!t) throw notFound();
    const [m] = await this.db
      .update(workspaceMembers)
      .set({ emailNotify: false })
      .where(and(eq(workspaceMembers.workspaceId, t.wid), eq(workspaceMembers.userId, t.uid)))
      .returning();
    const [w] = await this.db
      .select({ id: workspaces.id, name: workspaces.name })
      .from(workspaces)
      .where(eq(workspaces.id, t.wid));
    if (!m || !w) throw notFound();
    return { workspace: w, emailNotify: false };
  }
}
