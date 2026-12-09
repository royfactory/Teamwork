import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { users, type Database } from '@weave/db';
import {
  LoginBody,
  type RealtimeTicketResponse,
  type SessionDto,
  type SessionResponse,
} from '@weave/shared';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { TIMINGS } from '@weave/shared';
import { CurrentUser, Public } from '../../common/auth/decorators.js';
import type { AuthUser } from '../../common/auth/context.js';
import { DomainError, notFound } from '../../common/errors/domain-error.js';
import { CONFIG, CONNECTIONS, DB } from '../../common/infra/tokens.js';
import type { Connections } from '../../common/infra/connections.js';
import { limitWrite, rateLimit } from '../../common/rate-limit/rate-limit.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { assertSameOrigin } from '../../common/security/csrf.js';
import type { Config } from '../../config.js';
import { Publisher } from '../../realtime/publisher/publisher.js';
import { applyBrowserTimezone } from '../users/timezone.js';
import { toMeDto } from '../users/user.mapper.js';
import { PasswordLoginService } from './password-login.service.js';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';

export const REFRESH_COOKIE = 'weave_rt';
const COOKIE_PATH = '/api/v1/auth';

@Controller()
export class AuthController {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(DB) private readonly db: Database,
    @Inject(CONNECTIONS) private readonly conn: Connections,
    @Inject(PasswordLoginService) private readonly passwords: PasswordLoginService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(Publisher) private readonly publisher: Publisher,
  ) {}

  /** AUTH-02 더미 계정 로그인 (Entra 연결 전 임시) */
  @Public()
  @Post('auth/login')
  @HttpCode(200)
  async login(
    @Body(new ZodPipe(LoginBody)) body: ReturnType<typeof LoginBody.parse>,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionResponse> {
    if (!this.config.WEAVE_AUTH_PASSWORD_LOGIN) throw notFound();
    this.assertSameOrigin(req);
    await rateLimit(this.conn.redis, 'login-ip', req.ip, 30, 60);
    let user = await this.passwords.verify(body.email, body.password);
    // AUTH-06 시간대 기본값은 브라우저 시간대 (직접 고른 적이 없을 때만)
    if (body.timezone) {
      const tz = body.timezone;
      const { result } = await this.publisher.run((tx, events) =>
        applyBrowserTimezone(tx, events, user.id, tz),
      );
      if (result) user = result;
    }
    const { sessionId, refreshToken } = await this.sessions.create(user.id, {
      clientType: body.clientType,
      userAgent: req.headers['user-agent'],
      ip: req.ip,
    });
    this.setRefreshCookie(reply, refreshToken);
    const access = await this.tokens.signAccess({ userId: user.id, sessionId });
    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      user: toMeDto(user),
    };
  }

  /** AUTH-02 토큰 갱신 (Refresh rotation) */
  @Public()
  @Post('auth/refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionResponse> {
    this.assertSameOrigin(req);
    const presented = req.cookies[REFRESH_COOKIE];
    const rotated = presented ? await this.sessions.rotate(presented, { ip: req.ip }) : null;
    if (!rotated) {
      this.clearRefreshCookie(reply);
      throw new DomainError('UNAUTHENTICATED');
    }
    const [user] = await this.db.select().from(users).where(eq(users.id, rotated.userId));
    if (!user) throw new DomainError('UNAUTHENTICATED');
    // 유예 안의 직전 토큰이면 쿠키를 바꾸지 않는다 (이 브라우저는 이미 다른 탭이 받은 새 쿠키를 갖고 있다)
    if (rotated.refreshToken) this.setRefreshCookie(reply, rotated.refreshToken);
    const access = await this.tokens.signAccess({ userId: user.id, sessionId: rotated.sessionId });
    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      user: toMeDto(user),
    };
  }

  /** AUTH-02 로그아웃: 현재 기기의 세션만 끝낸다 */
  @Post('auth/logout')
  @HttpCode(204)
  async logout(
    @CurrentUser() me: AuthUser,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.sessions.revoke(me.sessionId, me.userId, 'logout');
    this.clearRefreshCookie(reply);
  }

  /** AUTH-05 로그인된 기기 목록 */
  @Get('me/sessions')
  async listSessions(@CurrentUser() me: AuthUser): Promise<SessionDto[]> {
    const rows = await this.sessions.list(me.userId);
    return rows.map((s) => ({
      id: s.id,
      clientType: s.clientType as 'web' | 'desktop',
      userAgent: s.userAgent,
      ip: s.ip,
      lastSeenAt: s.lastSeenAt.toISOString(),
      createdAt: s.createdAt.toISOString(),
      current: s.id === me.sessionId,
    }));
  }

  /** AUTH-05 개별 기기 로그아웃 */
  @Delete('me/sessions/:id')
  @HttpCode(204)
  async revokeSession(
    @CurrentUser() me: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    const mine = (await this.sessions.list(me.userId)).some((s) => s.id === id);
    if (!mine) throw notFound();
    await this.sessions.revoke(id, me.userId, 'logout');
  }

  /** AUTH-05 다른 모든 기기에서 로그아웃 */
  @Post('me/sessions/revoke-others')
  async revokeOthers(@CurrentUser() me: AuthUser): Promise<{ revoked: number }> {
    return { revoked: await this.sessions.revokeOthers(me.userId, me.sessionId) };
  }

  /** WebSocket 접속용 일회성 티켓 (04 §7.1, 30초) */
  @Post('realtime/ticket')
  @HttpCode(200)
  async ticket(@CurrentUser() me: AuthUser): Promise<RealtimeTicketResponse> {
    await limitWrite(this.conn.redis, 'ws-ticket', me.userId);
    const ticket = randomBytes(24).toString('base64url');
    const ttl = Math.ceil(TIMINGS.realtimeTicketTtlMs / 1000);
    await this.conn.redis.set(`ws-ticket:${ticket}`, JSON.stringify(me), 'EX', ttl);
    return { ticket, expiresAt: new Date(Date.now() + ttl * 1000).toISOString() };
  }

  /** ADM-04 쿠키를 만들거나 쓰는 경로는 우리 웹에서 온 요청만 받는다 (CSRF) */
  private assertSameOrigin(req: FastifyRequest) {
    assertSameOrigin(
      req.headers,
      [this.config.WEAVE_WEB_ORIGIN, ...this.config.WEAVE_EXTRA_WEB_ORIGINS],
      this.config.NODE_ENV === 'production',
    );
  }

  private setRefreshCookie(reply: FastifyReply, token: string) {
    reply.setCookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: this.config.WEAVE_COOKIE_SECURE,
      sameSite: 'lax',
      path: COOKIE_PATH,
      maxAge: Math.floor(TIMINGS.refreshTokenTtlMs / 1000),
    });
  }
  private clearRefreshCookie(reply: FastifyReply) {
    reply.clearCookie(REFRESH_COOKIE, {
      path: COOKIE_PATH,
      httpOnly: true,
      secure: this.config.WEAVE_COOKIE_SECURE,
      sameSite: 'lax',
    });
  }
}
