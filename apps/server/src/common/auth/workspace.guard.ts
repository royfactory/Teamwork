import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { workspaceMembers, type Database } from '@weave/db';
import type { WorkspaceRole } from '@weave/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { Connections } from '../infra/connections.js';
import { CONNECTIONS, DB } from '../infra/tokens.js';
import { DomainError, notFound } from '../errors/domain-error.js';
import { setRequestContext } from '../infra/request-context.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** /workspaces/:wid/** — 활성 멤버만 통과. 아니면 워크스페이스가 있는지도 숨긴다 (404, ADM-03) */
@Injectable()
export class WorkspaceGuard implements CanActivate {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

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
    setRequestContext({ workspaceId: wid });
    this.touchLastActive(wid, req.auth.userId);
    return true;
  }

  /** ADM-01 관리자 화면의 "마지막 활동": 5분에 한 번만 쓴다 (Redis 표시 → 조건부 UPDATE). 실패해도 요청은 계속 */
  private touchLastActive(wid: string, uid: string) {
    void (async () => {
      const first = await this.conn.redis.set(`wm-active:${wid}:${uid}`, '1', 'EX', 300, 'NX');
      if (first !== 'OK') return;
      await this.db
        .update(workspaceMembers)
        .set({ lastActiveAt: new Date() })
        .where(and(eq(workspaceMembers.workspaceId, wid), eq(workspaceMembers.userId, uid)));
    })().catch(() => {});
  }
}
export { UUID };
