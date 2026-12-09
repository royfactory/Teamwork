import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  channels,
  inviteLinks,
  users,
  workspaceAllowedDomains,
  workspaceInvites,
  workspaceMembers,
  workspaces,
  type Database,
} from '@weave/db';
import {
  INVITE_LINK_EXPIRY_MS,
  TIMINGS,
  type AcceptInviteResponse,
  type CreateEmailInvitesResponse,
  type CreateInviteLinkBody,
  type InviteLinkDto,
  type InvitePreviewDto,
  type WorkspaceRole,
} from '@weave/shared';
import { and, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { Actor, AuthUser } from '../../common/auth/context.js';
import type { Tx } from '../../common/db/tx.js';
import { DomainError, notFound } from '../../common/errors/domain-error.js';
import type { Connections } from '../../common/infra/connections.js';
import { CONFIG, CONNECTIONS, DB } from '../../common/infra/tokens.js';
import { hitBy } from '../../common/rate-limit/rate-limit.js';
import type { Config } from '../../config.js';
import { can } from '../../common/permission/policy.js';
import { PROVISIONAL } from '../../common/defaults/provisional.js';
import { Publisher } from '../../realtime/publisher/publisher.js';
import { emitDmReadOnlyChanged } from '../channels/channel.repo.js';
import { ChannelsService } from '../channels/channels.service.js';
import { toUserDto } from '../users/user.mapper.js';

/** mail.invite 작업 페이로드. 토큰 원문은 메일을 보내는 동안만 jobs에 있고, 처리되면 행과 함께 지워진다 */
export interface MailInviteJob {
  inviteId: string;
  email: string;
  token: string;
  workspaceName: string;
  inviterName: string;
  expiresAt: string;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
/** WS-03 남용 방지: 워크스페이스당 시간당 수신자 수, 같은 주소 재발송 간격 */
export const INVITE_RECIPIENTS_PER_HOUR = 200;
export const INVITE_RESEND_INTERVAL_SEC = 600;
const newToken = () => randomBytes(32).toString('base64url');

type LinkRow = typeof inviteLinks.$inferSelect;
type InviteRow = typeof workspaceInvites.$inferSelect;
const toLinkDto = (l: LinkRow): InviteLinkDto => ({
  id: l.id,
  token: l.token,
  createdBy: l.createdBy,
  expiresAt: l.expiresAt?.toISOString() ?? null,
  maxUses: l.maxUses,
  useCount: l.useCount,
  revokedAt: l.revokedAt?.toISOString() ?? null,
  createdAt: l.createdAt.toISOString(),
});

type Found =
  | { kind: 'link'; link: LinkRow; wid: string; invitedBy: string; expiresAt: Date | null }
  | { kind: 'email'; invite: InviteRow; wid: string; invitedBy: string; expiresAt: Date | null };

/** WS-03 초대 (04 §6.2). 권한은 workspaces.settings.whoCanInvite */
@Injectable()
export class InvitesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(Publisher) private readonly publisher: Publisher,
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  /**
   * 사내 전용: 초대 메일을 보낼 수 있는 도메인 = 전역 목록(WEAVE_INVITE_EMAIL_DOMAINS).
   * 워크스페이스에 허용 도메인(WS-04)이 있으면 그 안에서 더 좁힌다(교집합). 전역 목록 밖으로 넓힐 수는 없다
   */
  private async allowedDomains(wid: string): Promise<Set<string>> {
    const global = new Set(this.config.WEAVE_INVITE_EMAIL_DOMAINS);
    const rows = await this.db
      .select({ domain: workspaceAllowedDomains.domain })
      .from(workspaceAllowedDomains)
      .where(eq(workspaceAllowedDomains.workspaceId, wid));
    if (rows.length === 0) return global;
    return new Set(rows.map((r) => r.domain.toLowerCase()).filter((d) => global.has(d)));
  }

  private async assertCanInvite(actor: Actor) {
    const [w] = await this.db
      .select({ settings: workspaces.settings })
      .from(workspaces)
      .where(eq(workspaces.id, actor.workspaceId));
    if (
      !can(actor, 'workspace.invite', {
        workspaceAllowsMembers: (w?.settings.whoCanInvite ?? 'members') !== 'admins',
      })
    )
      throw new DomainError('FORBIDDEN', '초대 권한이 없습니다');
  }

  /** 이메일 초대: 이미 멤버면 건너뛰고, 대기 중인 초대가 있으면 새 토큰·새 만료로 갱신해서 다시 보낸다 */
  async inviteEmails(actor: Actor, emails: string[]): Promise<CreateEmailInvitesResponse> {
    await this.assertCanInvite(actor);
    const wid = actor.workspaceId;
    const unique = [...new Set(emails)];
    const allowed = await this.allowedDomains(wid);
    const outside = unique.filter(
      (e) => !allowed.has(e.slice(e.lastIndexOf('@') + 1).toLowerCase()),
    );
    if (outside.length > 0)
      throw new DomainError(
        'INVITE_EMAIL_DOMAIN_NOT_ALLOWED',
        '사내 이메일 주소로만 초대할 수 있습니다',
        {
          emails: outside,
        },
      );
    const members = await this.db
      .select({ email: users.email })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(
        and(
          eq(workspaceMembers.workspaceId, wid),
          eq(workspaceMembers.status, 'active'),
          inArray(users.email, unique),
        ),
      );
    const already = new Set(members.map((m) => m.email.toLowerCase()));
    const candidates = unique.filter((e) => !already.has(e));
    // 같은 주소에는 10분에 한 번만 다시 보낸다: 그 안에 다시 요청하면 기존 초대를 그대로 돌려주고 메일은 보내지 않는다
    const recentKey = (e: string) => `rl:invite-to:${wid}:${sha256(e)}`;
    const recentFlags = candidates.length
      ? await this.conn.redis.mget(candidates.map(recentKey))
      : [];
    const recent = candidates.filter((_, i) => recentFlags[i]);
    const targets = candidates.filter((_, i) => !recentFlags[i]);
    if (targets.length > 0) {
      // 워크스페이스당 시간당 수신자 200명
      const { count, ttl } = await hitBy(
        this.conn.redis,
        `rl:invite-ws:${wid}`,
        targets.length,
        3600,
      );
      if (count > INVITE_RECIPIENTS_PER_HOUR)
        throw new DomainError(
          'RATE_LIMITED',
          '초대를 너무 많이 보냈습니다. 잠시 후 다시 시도하세요',
          undefined,
          {
            'retry-after': String(ttl > 0 ? ttl : 3600),
          },
        );
    }
    const [ctx] = await this.db
      .select({ workspaceName: workspaces.name, inviterName: users.name })
      .from(workspaces)
      .innerJoin(users, eq(users.id, actor.userId))
      .where(eq(workspaces.id, wid));
    const expiresAt = new Date(Date.now() + TIMINGS.inviteEmailTtlMs);
    const { result } = await this.publisher.run(async (tx, events) => {
      const out: CreateEmailInvitesResponse['invites'] = [];
      for (const email of targets) {
        const token = newToken();
        const rows = await tx.execute<{ id: string; created_at: Date }>(sql`
          INSERT INTO workspace_invites (id, workspace_id, email, token_hash, invited_by, expires_at)
          VALUES (${uuidv7()}, ${wid}, ${email}, ${sha256(token)}, ${actor.userId}, ${expiresAt})
          ON CONFLICT (workspace_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL
          DO UPDATE SET token_hash = excluded.token_hash, invited_by = excluded.invited_by,
                        expires_at = excluded.expires_at
          RETURNING id, created_at`);
        const row = rows.rows[0]!;
        out.push({
          id: row.id,
          email,
          invitedBy: actor.userId,
          expiresAt: expiresAt.toISOString(),
          createdAt: new Date(row.created_at).toISOString(),
        });
        events.job(wid, 'mail.invite', {
          inviteId: row.id,
          email,
          token,
          workspaceName: ctx?.workspaceName ?? '',
          inviterName: ctx?.inviterName ?? '',
          expiresAt: expiresAt.toISOString(),
        } satisfies MailInviteJob);
      }
      if (recent.length > 0) {
        const pending = await tx
          .select()
          .from(workspaceInvites)
          .where(
            and(
              eq(workspaceInvites.workspaceId, wid),
              inArray(workspaceInvites.email, recent),
              isNull(workspaceInvites.acceptedAt),
              isNull(workspaceInvites.revokedAt),
            ),
          );
        for (const p of pending)
          out.push({
            id: p.id,
            email: p.email,
            invitedBy: p.invitedBy,
            expiresAt: p.expiresAt.toISOString(),
            createdAt: p.createdAt.toISOString(),
          });
      }
      return out;
    });
    if (targets.length > 0) {
      const pipe = this.conn.redis.pipeline();
      for (const e of targets) pipe.set(recentKey(e), '1', 'EX', INVITE_RESEND_INTERVAL_SEC);
      await pipe.exec();
    }
    return {
      invites: result,
      skipped: unique
        .filter((e) => already.has(e))
        .map((email) => ({ email, reason: 'already_member' as const })),
    };
  }

  async createLink(actor: Actor, body: CreateInviteLinkBody): Promise<InviteLinkDto> {
    await this.assertCanInvite(actor);
    const ttl = INVITE_LINK_EXPIRY_MS[body.expiresIn];
    const [l] = await this.db
      .insert(inviteLinks)
      .values({
        workspaceId: actor.workspaceId,
        token: newToken(),
        createdBy: actor.userId,
        expiresAt: ttl === null ? null : new Date(Date.now() + ttl),
        maxUses: body.maxUses,
      })
      .returning();
    return toLinkDto(l!);
  }

  /** 쓸 수 있는 링크만 (폐기·만료·횟수 초과 제외), 최신순 */
  async listLinks(actor: Actor): Promise<InviteLinkDto[]> {
    await this.assertCanInvite(actor);
    const rows = await this.db
      .select()
      .from(inviteLinks)
      .where(
        and(
          eq(inviteLinks.workspaceId, actor.workspaceId),
          isNull(inviteLinks.revokedAt),
          or(isNull(inviteLinks.expiresAt), gt(inviteLinks.expiresAt, sql`now()`)),
          or(isNull(inviteLinks.maxUses), sql`${inviteLinks.useCount} < ${inviteLinks.maxUses}`),
        ),
      )
      .orderBy(desc(inviteLinks.createdAt));
    return rows.map(toLinkDto);
  }

  async revokeLink(actor: Actor, id: string): Promise<void> {
    const [l] = await this.db
      .select()
      .from(inviteLinks)
      .where(and(eq(inviteLinks.workspaceId, actor.workspaceId), eq(inviteLinks.id, id)));
    if (!l) throw notFound();
    if (!can(actor, 'workspace.revoke_invite_link', { isAuthor: l.createdBy === actor.userId }))
      throw new DomainError('FORBIDDEN');
    await this.db
      .update(inviteLinks)
      .set({ revokedAt: new Date() })
      .where(and(eq(inviteLinks.id, l.id), isNull(inviteLinks.revokedAt)));
  }

  /** 토큰으로 초대를 찾는다. 없으면 404. invalid = 만료·폐기·사용 횟수 초과·이미 수락됨 */
  private async lookup(
    token: string,
    db: Tx | Database = this.db,
    lock = false,
  ): Promise<Found & { invalid: boolean }> {
    const q1 = db.select().from(inviteLinks).where(eq(inviteLinks.token, token));
    const [link] = lock ? await q1.for('update') : await q1;
    if (link)
      return {
        kind: 'link',
        link,
        wid: link.workspaceId,
        invitedBy: link.createdBy,
        expiresAt: link.expiresAt,
        invalid:
          !!link.revokedAt ||
          (!!link.expiresAt && link.expiresAt <= new Date()) ||
          (link.maxUses !== null && link.useCount >= link.maxUses),
      };
    const q2 = db
      .select()
      .from(workspaceInvites)
      .where(eq(workspaceInvites.tokenHash, sha256(token)));
    const [inv] = lock ? await q2.for('update') : await q2;
    if (!inv) throw notFound();
    return {
      kind: 'email',
      invite: inv,
      wid: inv.workspaceId,
      invitedBy: inv.invitedBy,
      expiresAt: inv.expiresAt,
      invalid: !!inv.revokedAt || !!inv.acceptedAt || inv.expiresAt <= new Date(),
    };
  }

  private async membership(db: Tx | Database, wid: string, uid: string) {
    const [m] = await db
      .select({ status: workspaceMembers.status, role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, wid), eq(workspaceMembers.userId, uid)));
    return m;
  }

  /**
   * 초대 확인. 이미 쓴(수락·만료·폐기·횟수 초과) 토큰이라도 **요청한 사람이 그 워크스페이스의 활성 멤버**면
   * `alreadyMember: true`로 200을 준다(수락 뒤 같은 링크를 다시 연 경우, 수락은 멱등). 그 밖의 사람에게는 410이다.
   * 이때 이메일은 요청한 사람 자신의 초대일 때만 보여준다
   */
  async preview(me: AuthUser, token: string): Promise<InvitePreviewDto> {
    const f = await this.lookup(token);
    const m = await this.membership(this.db, f.wid, me.userId);
    if (f.invalid && m?.status !== 'active') throw new DomainError('INVITE_INVALID');
    let email = f.kind === 'email' ? f.invite.email : null;
    if (f.invalid && email) {
      const [u] = await this.db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, me.userId));
      if (u?.email.toLowerCase() !== email.toLowerCase()) email = null;
    }
    const [w] = await this.db.select().from(workspaces).where(eq(workspaces.id, f.wid));
    if (!w) throw notFound();
    const [inviter] = await this.db
      .select({ id: users.id, name: users.name, displayName: users.displayName })
      .from(users)
      .where(eq(users.id, f.invitedBy));
    return {
      kind: f.kind,
      workspace: { id: w.id, name: w.name, slug: w.slug, iconUrl: null },
      invitedBy: inviter ? { userId: inviter.id, name: inviter.displayName ?? inviter.name } : null,
      email,
      expiresAt: f.expiresAt?.toISOString() ?? null,
      alreadyMember: m?.status === 'active',
    };
  }

  /**
   * 수락 (멱등). 이미 멤버면 그대로 돌려준다. 이메일 초대는 받은 주소의 계정만 수락할 수 있다.
   * 새 멤버는 #general과 설정한 기본 채널(공개·보관 안 됨)에 자동 참여하고, member.joined가 워크스페이스 전체에 간다
   */
  async accept(me: AuthUser, token: string): Promise<AcceptInviteResponse> {
    const { result } = await this.publisher.run(async (tx, events) => {
      const f = await this.lookup(token, tx, true);
      const [u] = await tx.select().from(users).where(eq(users.id, me.userId));
      if (!u) throw new DomainError('UNAUTHENTICATED');
      // 이미 쓴 토큰: 요청한 사람이 활성 멤버면 같은 응답(멱등), 아니면 410
      if (f.invalid && (await this.membership(tx, f.wid, me.userId))?.status !== 'active')
        throw new DomainError('INVITE_INVALID');
      if (
        !f.invalid &&
        f.kind === 'email' &&
        f.invite.email.toLowerCase() !== u.email.toLowerCase()
      )
        throw new DomainError('INVITE_EMAIL_MISMATCH');
      const [w] = await tx.select().from(workspaces).where(eq(workspaces.id, f.wid));
      if (!w) throw notFound();
      const [general] = await tx
        .select()
        .from(channels)
        .where(and(eq(channels.workspaceId, w.id), eq(channels.isGeneral, true)));
      if (!general) throw notFound();
      const existing = await this.membership(tx, w.id, me.userId);
      if (existing?.status === 'deactivated')
        throw new DomainError('FORBIDDEN', '이 워크스페이스에서 비활성화된 계정입니다');
      const respond = (role: WorkspaceRole) => ({
        workspace: { id: w.id, name: w.name, slug: w.slug, iconUrl: null, role },
        generalChannelId: general.id,
      });
      if (existing?.status === 'active') return respond(existing.role as WorkspaceRole);

      // 03 §17 Q7 잠정(08 D-Q7): 나갔던 사람은 예전 역할을 돌려받지 않고 일반 멤버로 시작한다
      if (existing)
        await tx
          .update(workspaceMembers)
          .set({ status: 'active', role: PROVISIONAL.rejoinRole, joinedAt: new Date() })
          .where(and(eq(workspaceMembers.workspaceId, w.id), eq(workspaceMembers.userId, u.id)));
      else
        await tx
          .insert(workspaceMembers)
          .values({ workspaceId: w.id, userId: u.id, role: 'member' });

      if (f.kind === 'link')
        await tx
          .update(inviteLinks)
          .set({ useCount: sql`${inviteLinks.useCount} + 1` })
          .where(eq(inviteLinks.id, f.link.id));
      else
        await tx
          .update(workspaceInvites)
          .set({ acceptedAt: new Date(), acceptedUserId: u.id })
          .where(eq(workspaceInvites.id, f.invite.id));

      events.emit(w.id, 'member.joined', { kind: 'workspace' }, { user: toUserDto(u) });
      // CH-06 나갔다 다시 들어온 사람과의 1:1 DM은 다시 쓸 수 있다
      if (existing) await emitDmReadOnlyChanged(tx, events, w.id, u.id);
      const defaults = w.settings.defaultChannelIds ?? [];
      const joinable = defaults.length
        ? await tx
            .select()
            .from(channels)
            .where(
              and(
                eq(channels.workspaceId, w.id),
                inArray(channels.id, defaults),
                eq(channels.type, 'public'),
                isNull(channels.archivedAt),
              ),
            )
        : [];
      for (const c of [general, ...joinable.filter((c) => c.id !== general.id)])
        await this.channels.addMembersTx(tx, events, c, [u.id]);
      return respond(existing ? PROVISIONAL.rejoinRole : 'member');
    });
    return result;
  }
}
