import { Inject, Injectable } from '@nestjs/common';
import { users, workspaceMembers, workspaces, type Database } from '@weave/db';
import {
  ListMembersQuery,
  UpdateWorkspaceBody,
  type AdminMemberDto,
  type ListMembersResponse,
  type MemberStatus,
  type ResolveSlugResponse,
  type UpdateMemberBody,
  type WorkspaceDetailDto,
  type WorkspaceRole,
} from '@weave/shared';
import { and, asc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { Actor, AuthUser } from '../../common/auth/context.js';
import { PG_UNIQUE_VIOLATION, pgErrorCode, type Tx } from '../../common/db/tx.js';
import { PROVISIONAL } from '../../common/defaults/provisional.js';
import { DomainError, notFound } from '../../common/errors/domain-error.js';
import type { Connections } from '../../common/infra/connections.js';
import { CONNECTIONS, DB } from '../../common/infra/tokens.js';
import { rateLimit } from '../../common/rate-limit/rate-limit.js';
import { can, type Action, type PolicyContext } from '../../common/permission/policy.js';
import { Publisher, type EventBuffer } from '../../realtime/publisher/publisher.js';
import { PasswordLoginService } from '../auth/password-login.service.js';
import { SessionService } from '../auth/session.service.js';
import { emitDmReadOnlyChanged, toChannelDto } from '../channels/channel.repo.js';
import { toUserDto } from '../users/user.mapper.js';
import { changedFields, recordAudit } from './audit.repo.js';
import {
  settingsOf,
  toWorkspaceDetailDto,
  toWorkspaceInfoDto,
  type WorkspaceRow,
} from './workspace.mapper.js';
import {
  claimSlug,
  findBySlug,
  activeWorkspaceCount,
  joinablePublicChannelIds,
  leaveAllChannels,
  lockMembers,
  lockWorkspace,
  memberRow,
  rememberOldSlug,
  revokeInviteLinks,
} from './workspace.repo.js';

type MemberRow = typeof workspaceMembers.$inferSelect;
type UserRow = typeof users.$inferSelect;

const forbid = (message?: string) => new DomainError('FORBIDDEN', message);
/** WS-05 slug 변경 한도: 워크스페이스당 [횟수, 초] */
export const SLUG_CHANGE_LIMIT = [5, 24 * 3600] as const;

export const toAdminMemberDto = (m: MemberRow, u: UserRow): AdminMemberDto => ({
  user: toUserDto(u),
  role: m.role as WorkspaceRole,
  status: m.status as MemberStatus,
  joinedAt: m.joinedAt.toISOString(),
  lastActiveAt: m.lastActiveAt?.toISOString() ?? null,
  deactivatedAt: m.deactivatedAt?.toISOString() ?? null,
});

const encCursor = (offset: number) =>
  Buffer.from(JSON.stringify({ o: offset })).toString('base64url');
function decCursor(c: string | undefined): number {
  if (!c) return 0;
  try {
    const o = (JSON.parse(Buffer.from(c, 'base64url').toString()) as { o?: unknown }).o;
    if (typeof o === 'number' && Number.isInteger(o) && o >= 0 && o <= 100_000) return o;
  } catch {
    /* 아래에서 400 */
  }
  throw new DomainError('VALIDATION_FAILED', 'cursor 값이 올바르지 않습니다');
}

/**
 * WS-05 워크스페이스 설정, WS-06 나가기, ADM-01 역할·소유권, ADM-02 비활성화 (04 §6.2).
 * 권한은 03 §12 정책 테이블(can)로 판단한다. 대상이 이 워크스페이스 멤버가 아니면 404(ADM-03),
 * 보이는 대상에 권한이 없으면 403(기존 초대·채널 관리와 같은 규칙)
 */
@Injectable()
export class WorkspaceAdminService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(Publisher) private readonly publisher: Publisher,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(PasswordLoginService) private readonly passwords: PasswordLoginService,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  private assertCan(actor: Pick<Actor, 'role'>, action: Action, ctx: PolicyContext = {}) {
    if (!can(actor, action, ctx)) throw forbid();
  }

  private async load(wid: string): Promise<WorkspaceRow> {
    const [w] = await this.db.select().from(workspaces).where(eq(workspaces.id, wid));
    if (!w) throw notFound();
    return w;
  }

  /** GET /workspaces/:wid (WS-05) */
  async get(actor: Actor): Promise<WorkspaceDetailDto> {
    return toWorkspaceDetailDto(await this.load(actor.workspaceId), actor.role);
  }

  /** GET /workspaces/by-slug/:slug (WS-05) — 활성 멤버만 (아니면 404) */
  async resolveSlug(me: AuthUser, slug: string): Promise<ResolveSlugResponse> {
    const found = await findBySlug(this.db, slug.toLowerCase());
    if (!found) throw notFound();
    const m = await memberRow(this.db, found.wid, me.userId);
    if (m?.status !== 'active') throw notFound();
    return { workspaceId: found.wid, slug: found.slug, redirected: found.redirected };
  }

  /** PATCH /workspaces/:wid (WS-05). slug는 소유자만, 나머지는 관리자 */
  async update(
    actor: Actor,
    body: ReturnType<typeof UpdateWorkspaceBody.parse>,
  ): Promise<WorkspaceDetailDto> {
    this.assertCan(actor, 'workspace.update_settings');
    if (body.slug !== undefined) this.assertCan(actor, 'workspace.change_slug');
    const wid = actor.workspaceId;
    // WS-05 slug 변경은 워크스페이스당 하루 5번 (이전 slug 점유 남용 방지). 실제로 바뀌는 요청만 센다
    if (body.slug !== undefined && body.slug !== (await this.load(wid)).slug)
      await rateLimit(this.conn.redis, 'slug-change', wid, ...SLUG_CHANGE_LIMIT);
    let defaults: string[] | undefined;
    if (body.defaultChannelIds) {
      const ids = [...new Set(body.defaultChannelIds)];
      const ok = await joinablePublicChannelIds(this.db, wid, ids);
      const bad = ids.filter((id) => !ok.has(id));
      if (bad.length)
        throw new DomainError(
          'VALIDATION_FAILED',
          '기본 채널은 보관되지 않은 공개 채널만 고를 수 있습니다',
          { channelIds: bad },
        );
      defaults = ids;
    }
    try {
      const { result } = await this.publisher.run(async (tx, events) => {
        const cur = await lockWorkspace(tx, wid);
        if (!cur) throw notFound();
        const before = settingsOf(cur);
        const settings = {
          ...before,
          ...(body.whoCanInvite ? { whoCanInvite: body.whoCanInvite } : {}),
          ...(body.whoCanCreateChannels ? { whoCanCreateChannels: body.whoCanCreateChannels } : {}),
          ...(body.maxFileSizeMb ? { maxFileSizeMb: body.maxFileSizeMb } : {}),
          ...(defaults ? { defaultChannelIds: defaults } : {}),
        };
        const slug = body.slug !== undefined && body.slug !== cur.slug ? body.slug : undefined;
        if (slug) {
          if (!(await claimSlug(tx, wid, slug))) throw new DomainError('SLUG_TAKEN');
          await rememberOldSlug(tx, wid, cur.slug);
        }
        const [w] = await tx
          .update(workspaces)
          .set({
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(slug ? { slug } : {}),
            settings,
            updatedAt: new Date(),
          })
          .where(eq(workspaces.id, wid))
          .returning();
        // 09 §4.4 감사 로그: slug 변경과 그 밖 설정 변경을 따로 남긴다
        if (slug)
          await recordAudit(tx, wid, {
            actorId: actor.userId,
            action: 'workspace.slug_changed',
            details: { before: cur.slug, after: slug },
          });
        const changed = changedFields(
          { name: cur.name, ...before },
          { name: w!.name, ...settings },
        );
        if (changed)
          await recordAudit(tx, wid, {
            actorId: actor.userId,
            action: 'workspace.settings_changed',
            details: changed,
          });
        // 03 §17 Q6 잠정: "관리자만"으로 바꾸는 순간 일반 멤버가 만든 초대 링크를 폐기한다 (이메일 초대는 유지)
        if (
          before.whoCanInvite !== 'admins' &&
          settings.whoCanInvite === 'admins' &&
          PROVISIONAL.revokeMemberInviteLinksWhenAdminsOnly
        )
          await revokeInviteLinks(tx, wid, { nonAdminCreators: true });
        events.emit(
          wid,
          'workspace.updated',
          { kind: 'workspace' },
          {
            workspace: toWorkspaceInfoDto(w!),
          },
        );
        return toWorkspaceDetailDto(w!, actor.role);
      });
      return result;
    } catch (err) {
      if (pgErrorCode(err) === PG_UNIQUE_VIOLATION) throw new DomainError('SLUG_TAKEN');
      throw err;
    }
  }

  /** GET /workspaces/:wid/members (ADM-01, 관리자) */
  async listMembers(
    actor: Actor,
    q: ReturnType<typeof ListMembersQuery.parse>,
  ): Promise<ListMembersResponse> {
    this.assertCan(actor, 'workspace.list_members');
    const offset = decCursor(q.cursor);
    const conds: Array<SQL | undefined> = [
      eq(workspaceMembers.workspaceId, actor.workspaceId),
      q.status
        ? eq(workspaceMembers.status, q.status)
        : inArray(workspaceMembers.status, ['active', 'deactivated']),
      q.role ? eq(workspaceMembers.role, q.role) : undefined,
    ];
    if (q.q) {
      const p = `%${q.q.replace(/[%_\\]/g, '\\$&')}%`;
      conds.push(
        or(
          sql`${users.name} ILIKE ${p}`,
          sql`${users.displayName} ILIKE ${p}`,
          sql`${users.email}::text ILIKE ${p}`,
        ),
      );
    }
    const rows = await this.db
      .select({ m: workspaceMembers, u: users })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(and(...conds))
      .orderBy(asc(users.name), asc(users.id))
      .limit(q.limit + 1)
      .offset(offset);
    return {
      members: rows.slice(0, q.limit).map((r) => toAdminMemberDto(r.m, r.u)),
      nextCursor: rows.length > q.limit ? encCursor(offset + q.limit) : null,
    };
  }

  /** PATCH /workspaces/:wid/members/:uid (ADM-01 역할, ADM-02 비활성화·재활성화) */
  async updateMember(actor: Actor, uid: string, body: UpdateMemberBody): Promise<AdminMemberDto> {
    const wid = actor.workspaceId;
    const action: Action =
      'role' in body
        ? 'member.change_role'
        : body.status === 'deactivated'
          ? 'member.deactivate'
          : 'member.reactivate';
    const check = (actorRole: WorkspaceRole, target: MemberRow) =>
      this.assertCan({ role: actorRole }, action, {
        targetRole: target.role as WorkspaceRole,
        isSelf: uid === actor.userId,
      });
    const target = await memberRow(this.db, wid, uid);
    // 나간 사람은 이 워크스페이스 멤버가 아니다 (존재를 숨긴다)
    if (!target || target.status === 'left') throw notFound();
    check(actor.role, target);

    let deactivated = false;
    const { result } = await this.publisher.run(async (tx, events) => {
      // 행위자와 대상의 멤버 행을 함께(user_id 순서로) 잠그고 권한을 다시 판단한다:
      // 가드 통과 뒤 행위자가 강등·비활성화됐거나 대상의 역할이 바뀌었을 수 있다 (동시 요청)
      const locked = await lockMembers(tx, wid, [actor.userId, uid]);
      const me = locked.get(actor.userId);
      const m = locked.get(uid);
      if (!me || me.status !== 'active') throw notFound();
      if (!m || m.status === 'left') throw notFound();
      check(me.role as WorkspaceRole, m);
      let next = m;
      if ('role' in body) {
        if (m.status !== 'active')
          throw new DomainError('CONFLICT', '비활성화된 멤버의 역할은 바꿀 수 없습니다');
        if (m.role !== body.role) {
          next = (await this.setMember(tx, wid, uid, { role: body.role }))!;
          await recordAudit(tx, wid, {
            actorId: actor.userId,
            action: 'member.role_changed',
            targetUserId: uid,
            details: { before: m.role, after: body.role },
          });
          // 03 §17 Q6 확장: 초대 권한이 "관리자만"일 때 관리자에서 내려오면 그 사람이 만든 링크도 폐기한다
          if (body.role === 'member' && PROVISIONAL.revokeMemberInviteLinksWhenAdminsOnly) {
            const [w] = await tx.select().from(workspaces).where(eq(workspaces.id, wid));
            if (w && settingsOf(w).whoCanInvite === 'admins')
              await revokeInviteLinks(tx, wid, { createdBy: uid });
          }
          events.emit(
            wid,
            'member.role_changed',
            { kind: 'workspace' },
            { userId: uid, role: body.role },
          );
        }
      } else if (body.status === 'deactivated' && m.status === 'active') {
        next = (await this.setMember(tx, wid, uid, {
          status: 'deactivated',
          deactivatedAt: new Date(),
          deactivatedBy: actor.userId,
        }))!;
        await recordAudit(tx, wid, {
          actorId: actor.userId,
          action: 'member.deactivated',
          targetUserId: uid,
          details: { role: m.role },
        });
        if (PROVISIONAL.deactivationRevokesInviteLinks)
          await revokeInviteLinks(tx, wid, { createdBy: uid });
        events.emit(wid, 'member.deactivated', { kind: 'workspace' }, { userId: uid });
        await emitDmReadOnlyChanged(tx, events, wid, uid);
        deactivated = true;
      } else if (body.status === 'active' && m.status === 'deactivated') {
        next = (await this.setMember(tx, wid, uid, {
          status: 'active',
          deactivatedAt: null,
          deactivatedBy: null,
        }))!;
        await recordAudit(tx, wid, {
          actorId: actor.userId,
          action: 'member.reactivated',
          targetUserId: uid,
          details: { role: next.role },
        });
        const [u] = await tx.select().from(users).where(eq(users.id, uid));
        events.emit(
          wid,
          'member.reactivated',
          { kind: 'workspace' },
          { user: toUserDto(u!), role: next.role as WorkspaceRole },
        );
        await emitDmReadOnlyChanged(tx, events, wid, uid);
      }
      const [u] = await tx.select().from(users).where(eq(users.id, uid));
      return toAdminMemberDto(next, u!);
    });
    // ADM-02 잠정(08 D-ADM02): 기본은 그 워크스페이스만 막는다(Gateway 구독 해제 + WorkspaceGuard).
    // 활성 워크스페이스가 하나도 남지 않으면(또는 플래그를 켜면) 커밋 뒤 모든 세션을 폐기한다(session.revoked → 4001)
    if (deactivated) {
      const revoke =
        PROVISIONAL.deactivationRevokesSessions ||
        (PROVISIONAL.revokeSessionsWhenNoActiveWorkspace &&
          (await activeWorkspaceCount(this.db, uid)) === 0);
      if (revoke) await this.sessions.revokeAll(uid, 'admin');
    }
    return result;
  }

  private async setMember(tx: Tx, wid: string, uid: string, set: Partial<MemberRow>) {
    const [row] = await tx
      .update(workspaceMembers)
      .set(set)
      .where(and(eq(workspaceMembers.workspaceId, wid), eq(workspaceMembers.userId, uid)))
      .returning();
    return row;
  }

  /** POST /workspaces/:wid/transfer-ownership (ADM-01). 비밀번호를 다시 확인한다. 이전 소유자는 관리자 */
  async transferOwnership(
    actor: Actor,
    body: { userId: string; password: string },
  ): Promise<WorkspaceDetailDto> {
    this.assertCan(actor, 'workspace.transfer_ownership');
    const wid = actor.workspaceId;
    if (body.userId === actor.userId)
      throw new DomainError('VALIDATION_FAILED', '다른 멤버에게만 이전할 수 있습니다');
    const target = await memberRow(this.db, wid, body.userId);
    if (!target || target.status === 'left') throw notFound();
    if (target.status !== 'active')
      throw new DomainError('CONFLICT', '활성 멤버에게만 이전할 수 있습니다');
    await this.passwords.confirm(actor.userId, body.password);
    const { result } = await this.publisher.run(async (tx, events) => {
      const w = await lockWorkspace(tx, wid);
      if (!w) throw notFound();
      // 워크스페이스마다 소유자는 1명: 잠근 뒤 아직 내가 소유자인지 다시 본다
      if (w.ownerId !== actor.userId) throw forbid();
      const t = await memberRow(tx, wid, body.userId, true);
      if (!t || t.status !== 'active')
        throw new DomainError('CONFLICT', '활성 멤버에게만 이전할 수 있습니다');
      const [updated] = await tx
        .update(workspaces)
        .set({ ownerId: body.userId, updatedAt: new Date() })
        .where(eq(workspaces.id, wid))
        .returning();
      await this.setMember(tx, wid, actor.userId, { role: 'admin' });
      await this.setMember(tx, wid, body.userId, { role: 'owner' });
      // 09 §4.4 감사 로그 (비밀번호 재확인은 위에서 끝났다. 비밀번호는 남기지 않는다)
      await recordAudit(tx, wid, {
        actorId: actor.userId,
        action: 'workspace.ownership_transferred',
        targetUserId: body.userId,
        details: { from: actor.userId, to: body.userId, previousRoleOfTarget: t.role },
      });
      events.emit(
        wid,
        'member.role_changed',
        { kind: 'workspace' },
        {
          userId: body.userId,
          role: 'owner',
        },
      );
      events.emit(
        wid,
        'member.role_changed',
        { kind: 'workspace' },
        {
          userId: actor.userId,
          role: 'admin',
        },
      );
      events.emit(
        wid,
        'workspace.updated',
        { kind: 'workspace' },
        {
          workspace: toWorkspaceInfoDto(updated!),
        },
      );
      return toWorkspaceDetailDto(updated!, 'admin');
    });
    return result;
  }

  /** POST /workspaces/:wid/leave (WS-06). 메시지·파일은 남는다. 소유자는 먼저 소유권을 이전해야 한다 */
  async leave(actor: Actor): Promise<void> {
    const wid = actor.workspaceId;
    await this.publisher.run(async (tx, events) => {
      const w = await lockWorkspace(tx, wid);
      if (!w) throw notFound();
      if (w.ownerId === actor.userId || actor.role === 'owner')
        throw new DomainError('OWNER_MUST_TRANSFER', '소유권을 이전한 뒤에 나갈 수 있습니다');
      const m = await memberRow(tx, wid, actor.userId, true);
      if (!m || m.status !== 'active') return;
      await this.setMember(tx, wid, actor.userId, { status: 'left' });
      await this.leaveChannels(tx, events, wid, actor.userId);
      if (PROVISIONAL.deactivationRevokesInviteLinks)
        await revokeInviteLinks(tx, wid, { createdBy: actor.userId });
      events.emit(wid, 'member.left', { kind: 'workspace' }, { userId: actor.userId });
      // CH-06 나간 사람과의 1:1 DM도 읽기 전용 (DM 멤버십은 남는다, leaveAllChannels는 채널만 뺀다)
      await emitDmReadOnlyChanged(tx, events, wid, actor.userId);
    });
  }

  private async leaveChannels(tx: Tx, events: EventBuffer, wid: string, uid: string) {
    const left = await leaveAllChannels(tx, wid, uid);
    for (const c of left)
      events.emit(
        wid,
        'channel.member_left',
        { kind: 'channel', channelId: c.id },
        {
          channel: toChannelDto(c),
          userIds: [uid],
        },
      );
  }
}
