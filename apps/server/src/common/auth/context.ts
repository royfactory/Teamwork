import type { WorkspaceRole } from '@weave/shared';

/** 인증된 요청의 주체 */
export interface AuthUser {
  userId: string;
  sessionId: string;
}

/** 워크스페이스 범위 요청의 주체 (권한 판단의 actor) */
export interface Actor extends AuthUser {
  workspaceId: string;
  role: WorkspaceRole;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthUser;
    actor?: Actor;
  }
}
