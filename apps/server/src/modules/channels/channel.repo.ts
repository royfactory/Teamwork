import { channelMembers, channels } from '@weave/db';
import type { ChannelDto } from '@weave/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { DbOrTx } from '../../common/db/tx.js';
import { notFound } from '../../common/errors/domain-error.js';
import { UUID } from '../../common/auth/workspace.guard.js';

export type ChannelRow = typeof channels.$inferSelect;
export const isDm = (c: Pick<ChannelRow, 'type'>) => c.type === 'dm' || c.type === 'group_dm';

export function toChannelDto(c: ChannelRow, dmUserIds: string[] | null = null): ChannelDto {
  return {
    id: c.id,
    workspaceId: c.workspaceId,
    type: c.type,
    name: c.name,
    topic: c.topic,
    purpose: c.purpose,
    isGeneral: c.isGeneral,
    createdBy: c.createdBy,
    archivedAt: c.archivedAt?.toISOString() ?? null,
    memberCount: c.memberCount,
    lastSeq: c.lastSeq,
    lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
    dmUserIds: isDm(c) ? (dmUserIds ?? []) : null,
  };
}

/** 워크스페이스 범위로만 찾는다 (규칙 2). 다른 워크스페이스의 ID면 없는 것으로 본다 */
export async function findChannel(
  db: DbOrTx,
  wid: string,
  cid: string,
  forUpdate = false,
): Promise<ChannelRow | undefined> {
  if (!UUID.test(cid)) return undefined;
  const q = db
    .select()
    .from(channels)
    .where(and(eq(channels.workspaceId, wid), eq(channels.id, cid)));
  const [row] = forUpdate ? await q.for('update') : await q;
  return row;
}

export async function activeMember(db: DbOrTx, wid: string, cid: string, uid: string) {
  const [m] = await db
    .select()
    .from(channelMembers)
    .where(
      and(
        eq(channelMembers.workspaceId, wid),
        eq(channelMembers.channelId, cid),
        eq(channelMembers.userId, uid),
        isNull(channelMembers.leftAt),
      ),
    );
  return m;
}

export async function activeMemberIds(db: DbOrTx, wid: string, cid: string): Promise<string[]> {
  const rows = await db
    .select({ userId: channelMembers.userId })
    .from(channelMembers)
    .where(
      and(
        eq(channelMembers.workspaceId, wid),
        eq(channelMembers.channelId, cid),
        isNull(channelMembers.leftAt),
      ),
    );
  return rows.map((r) => r.userId);
}

export async function dmMemberMap(
  db: DbOrTx,
  wid: string,
  cids: string[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (cids.length === 0) return map;
  const rows = await db
    .select({ channelId: channelMembers.channelId, userId: channelMembers.userId })
    .from(channelMembers)
    .where(
      and(
        eq(channelMembers.workspaceId, wid),
        inArray(channelMembers.channelId, cids),
        isNull(channelMembers.leftAt),
      ),
    );
  for (const r of rows) map.set(r.channelId, [...(map.get(r.channelId) ?? []), r.userId]);
  return map;
}

export async function channelDto(db: DbOrTx, c: ChannelRow): Promise<ChannelDto> {
  return toChannelDto(c, isDm(c) ? await activeMemberIds(db, c.workspaceId, c.id) : null);
}

/**
 * 읽기 권한: 공개 채널은 워크스페이스 멤버 누구나(미리보기, CH-03), 비공개·DM은 멤버만.
 * 권한이 없으면 존재 여부를 숨긴다 (404, ADM-03)
 */
export async function requireReadable(db: DbOrTx, wid: string, cid: string, uid: string) {
  const channel = await findChannel(db, wid, cid);
  if (!channel) throw notFound();
  const member = await activeMember(db, wid, cid, uid);
  if (channel.type !== 'public' && !member) throw notFound();
  return { channel, member };
}
