import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { workspaceMembers, type Database } from '@weave/db';
import type { WorkspaceRole } from '@weave/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { DB } from '../infra/tokens.js';
import { DomainError, notFound } from '../errors/domain-error.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** /workspaces/:wid/** — 활성 멤버만 통과. 아니면 워크스페이스가 있는지도 숨긴다 (404, ADM-03) */
@Injectable()
export class WorkspaceGuard implements CanActivate {
  constructor(@Inject(DB) private readonly db: Database) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<FastifyRequest<{ Params: { wid?: string } }>>();
    if (!req.auth) throw new DomainError('UNAUTHENTICATED');
    const wid = req.params.wid;
    if (!wid || !UUID.test(wid)) throw notFound();
    const [m] = await this.db
      .select({ role: workspaceMembers.role, status: workspaceMembers.status })
      .from(workspaceMembers)
      .where(
        and(eq(workspaceMembers.workspaceId, wid), eq(workspaceMembers.userId, req.auth.userId)),
      );
    if (!m || m.status !== 'active') throw notFound();
    req.actor = { ...req.auth, workspaceId: wid, role: m.role as WorkspaceRole };
    return true;
  }
}
export { UUID };
