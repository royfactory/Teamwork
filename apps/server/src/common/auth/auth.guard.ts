import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { TokenService } from '../../modules/auth/token.service.js';
import { SessionService } from '../../modules/auth/session.service.js';
import { DomainError } from '../errors/domain-error.js';
import { IS_PUBLIC } from './decorators.js';
import { setRequestContext } from '../infra/request-context.js';

/** 전역 가드: Bearer Access 토큰 검증 + 폐기된 세션 확인 (04 §8.1) */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]))
      return true;
    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new DomainError('UNAUTHENTICATED');
    const claims = await this.tokens.verifyAccess(header.slice(7));
    if (!claims || (await this.sessions.isRevoked(claims.sessionId)))
      throw new DomainError('UNAUTHENTICATED');
    req.auth = claims;
    // 이 요청의 로그에 userId가 붙는다 (09 §4.1)
    setRequestContext({ userId: claims.userId });
    return true;
  }
}
