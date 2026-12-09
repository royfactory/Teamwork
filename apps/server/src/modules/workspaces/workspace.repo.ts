import {
  activities,
  channelMembers,
  channels,
  inviteLinks,
  mentionInbox,
  workspaceMembers,
  workspaceSlugHistory,
  workspaces,
} from '@weave/db';
import { TIMINGS } from '@weave/shared';
import { and, asc, desc, eq, gt, inArray, isNull, lte, ne, notInArray, or, sql } from 'drizzle-orm';
import type { DbOrTx, Tx } from '../../common/db/tx.js';
import type { WorkspaceRow } from './workspace.mapper.js';

// WS-05/06, ADM-01/02 워크스페이스·멤버 쿼리. 모든 함수는 workspaceId를 받는다 (04 §5.5)

const slugCutoff = () => new Date(Date.now() - TIMINGS.slugRedirectTtlMs);

export async function lockWorkspace(tx: Tx, wid: string): Promise<WorkspaceRow | undefined> {
  const [w] = await tx.select().from(workspaces).where(eq(workspaces.id, wid)).for('update');
  return w;
}

export async function memberRow(db: DbOrTx, wid: string, uid: string, lock = false) {
  const q = db
    .select()
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, wid), eq(workspaceMembers.userId, uid)));
  const [m] = lock ? await q.for('update') : await q;
  return m;
}

/** 여러 멤버 행을 user_id 순서로 잠근다 (교착 방지) */
export async function lockMembers(tx: Tx, wid: string, uids: string[]) {
  const rows = await tx
    .select()
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, wid),
        inArray(workspaceMembers.userId, [...new Set(uids)]),
      ),
    )
    .orderBy(asc(workspaceMembers.userId))
    .for('update');
  return new Map(rows.map((r) => [r.userId, r]));
}

/** ADM-02 이 사용자가 활성 멤버인 워크스페이스 수 (사용자 단위 조회라 workspaceId가 없다) */
export async function activeWorkspaceCount(db: DbOrTx, uid: string): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.userId, uid), eq(workspaceMembers.status, 'active')));
  return r?.n ?? 0;
}

/**
 * WS-05 이 slug를 이 워크스페이스가 쓸 수 있는가: 다른 워크스페이스의 현재 slug도, 30일 안의 이전 slug도 아니어야 한다.
 * 쓸 수 있으면 걸리는 이력(자기 것이거나 기간이 지난 것)을 지운다. wid가 null이면 새 워크스페이스
 */
export async function claimSlug(tx: Tx, wid: string | null, slug: string): Promise<boolean> {
  const [taken] = await tx
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(and(eq(workspaces.slug, slug), wid ? ne(workspaces.id, wid) : undefined));
  if (taken) return false;
  const [held] = await tx
    .select({ wid: workspaceSlugHistory.workspaceId })
    .from(workspaceSlugHistory)
    .where(
      and(
        eq(workspaceSlugHistory.oldSlug, slug),
        gt(workspaceSlugHistory.changedAt, slugCutoff()),
        wid ? ne(workspaceSlugHistory.workspaceId, wid) : undefined,
      ),
    );
  if (held) return false;
  await tx.delete(workspaceSlugHistory).where(eq(workspaceSlugHistory.oldSlug, slug));
  return true;
}

/** WS-05 워크스페이스마다 남기는 이전 slug 수 (오래된 것부터 지운다: slug 점유 남용 방지) */
export const SLUG_HISTORY_PER_WORKSPACE = 3;

/** WS-05 이전 slug를 30일 동안 남긴다 (새 URL로 보내고, 다른 워크스페이스가 가져가지 못하게). 최근 3개까지 */
export async function rememberOldSlug(tx: Tx, wid: string, oldSlug: string) {
  await tx
    .insert(workspaceSlugHistory)
    .values({ oldSlug, workspaceId: wid, changedAt: new Date() })
    .onConflictDoUpdate({
      target: workspaceSlugHistory.oldSlug,
      set: { workspaceId: wid, changedAt: new Date() },
    });
  const keep = await tx
    .select({ s: workspaceSlugHistory.oldSlug })
    .from(workspaceSlugHistory)
    .where(eq(workspaceSlugHistory.workspaceId, wid))
    .orderBy(desc(workspaceSlugHistory.changedAt))
    .limit(SLUG_HISTORY_PER_WORKSPACE);
  await tx.delete(workspaceSlugHistory).where(
    and(
      eq(workspaceSlugHistory.workspaceId, wid),
      notInArray(
        workspaceSlugHistory.oldSlug,
        keep.map((k) => k.s),
      ),
    ),
  );
}

/** WS-05 slug → 현재 워크스페이스 (현재 slug 또는 30일 안의 이전 slug) */
export async function findBySlug(
  db: DbOrTx,
  slug: string,
): Promise<{ wid: string; slug: string; redirected: boolean } | null> {
  const [cur] = await db
    .select({ id: workspaces.id, slug: workspaces.slug })
    .from(workspaces)
    .where(eq(workspaces.slug, slug));
  if (cur) return { wid: cur.id, slug: cur.slug, redirected: false };
  const [old] = await db
    .select({ id: workspaces.id, slug: workspaces.slug })
    .from(workspaceSlugHistory)
    .innerJoin(workspaces, eq(workspaces.id, workspaceSlugHistory.workspaceId))
    .where(
      and(eq(workspaceSlugHistory.oldSlug, slug), gt(workspaceSlugHistory.changedAt, slugCutoff())),
    );
  return old ? { wid: old.id, slug: old.slug, redirected: true } : null;
}

/** 8.7 cron: 30일 지난 slug 이력 지우기 */
export async function cleanupSlugHistory(db: DbOrTx): Promise<number> {
  const rows = await db
    .delete(workspaceSlugHistory)
    .where(lte(workspaceSlugHistory.changedAt, slugCutoff()))
    .returning({ s: workspaceSlugHistory.oldSlug });
  return rows.length;
}

/**
 * 초대 링크 폐기. createdBy를 주면 그 사람이 만든 것만, onlyMemberRole이면 지금 일반 멤버(또는 활성 멤버가 아닌 사람)가 만든 것만
 * (03 §17 Q6, ADM-02)
 */
export async function revokeInviteLinks(
  tx: Tx,
  wid: string,
  by: { createdBy: string } | { nonAdminCreators: true },
): Promise<number> {
  const creatorCond =
    'createdBy' in by
      ? eq(inviteLinks.createdBy, by.createdBy)
      : sql`${inviteLinks.createdBy} NOT IN (SELECT user_id FROM workspace_members
             WHERE workspace_id = ${wid} AND status = 'active' AND role IN ('owner', 'admin'))`;
  const rows = await tx
    .update(inviteLinks)
    .set({ revokedAt: new Date() })
    .where(and(eq(inviteLinks.workspaceId, wid), isNull(inviteLinks.revokedAt), creatorCond))
    .returning({ id: inviteLinks.id });
  return rows.length;
}

/** 공개·보관 안 된 채널만 남긴다 (WS-05 기본 채널) */
export async function joinablePublicChannelIds(
  db: DbOrTx,
  wid: string,
  ids: string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: channels.id })
    .from(channels)
    .where(
      and(
        eq(channels.workspaceId, wid),
        inArray(channels.id, ids),
        eq(channels.type, 'public'),
        isNull(channels.archivedAt),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

/**
 * WS-06 나가기: DM을 뺀 채널 멤버십을 끝낸다(인원 수, 안 읽은 멘션, 안 읽은 Activity 포함). 끝낸 채널 행을 돌려준다.
 * DM·그룹 DM 멤버십은 대화 상대 화면이 그대로 보이도록 남긴다(워크스페이스 가드가 접근을 막는다)
 */
export async function leaveAllChannels(tx: Tx, wid: string, uid: string) {
  const left = await tx
    .update(channelMembers)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(channelMembers.workspaceId, wid),
        eq(channelMembers.userId, uid),
        isNull(channelMembers.leftAt),
        sql`${channelMembers.channelId} IN (SELECT id FROM channels WHERE workspace_id = ${wid} AND type IN ('public', 'private'))`,
      ),
    )
    .returning({ cid: channelMembers.channelId });
  const ids = left.map((l) => l.cid);
  if (ids.length === 0) return [];
  const rows = await tx
    .update(channels)
    .set({ memberCount: sql`GREATEST(${channels.memberCount} - 1, 0)`, updatedAt: new Date() })
    .where(and(eq(channels.workspaceId, wid), inArray(channels.id, ids)))
    .returning();
  await tx
    .delete(mentionInbox)
    .where(and(eq(mentionInbox.workspaceId, wid), eq(mentionInbox.userId, uid)));
  await tx
    .update(activities)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(activities.workspaceId, wid),
        eq(activities.userId, uid),
        isNull(activities.readAt),
        or(inArray(activities.channelId, ids), isNull(activities.channelId)),
      ),
    );
  return rows;
}
