import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { DomainError } from '../errors/domain-error.js';
import type { Actor, AuthUser } from './context.js';

export const IS_PUBLIC = 'weave:public';
/** 인증 없이 접근하는 엔드포인트 (로그인, 토큰 갱신, 헬스체크) */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const auth = ctx.switchToHttp().getRequest<FastifyRequest>().auth;
  if (!auth) throw new DomainError('UNAUTHENTICATED');
  return auth;
});

/** WorkspaceGuard를 통과한 요청의 actor */
export const CurrentActor = createParamDecorator((_: unknown, ctx: ExecutionContext): Actor => {
  const actor = ctx.switchToHttp().getRequest<FastifyRequest>().actor;
  if (!actor) throw new Error('WorkspaceGuard가 필요한 경로입니다');
  return actor;
});
