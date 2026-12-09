import { channelMembers, channels, workspaceMembers } from '@weave/db';
import type { ChannelDto, ConversationReadOnlyReason } from '@weave/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { DbOrTx } from '../../common/db/tx.js';
import { DomainError, notFound } from '../../common/errors/domain-error.js';
import { UUID } from '../../common/auth/workspace.guard.js';
import type { EventBuffer } from '../../realtime/publisher/publisher.js';

export type ChannelRow = typeof channels.$inferSelect;
export const isDm = (c: Pick<ChannelRow, 'type'>) => c.type === 'dm' || c.type === 'group_dm';

/**
 * readOnlyReason: CH-06 1:1 DM이면 dmReadOnlyReasons()로 구한 값을 넘긴다.
 * 생략하면 null — 상대가 활성 멤버임이 확실한 경로(DM 열기·만들기, 채널)에서만 생략한다
 */
export function toChannelDto(
  c: ChannelRow,
  dmUserIds: string[] | null = null,
  readOnlyReason: ConversationReadOnlyReason | null = null,
): ChannelDto {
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
    readOnlyReason: c.type === 'dm' ? readOnlyReason : null,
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
  if (!isDm(c)) return toChannelDto(c);
  const [ids, ro] = await Promise.all([
    activeMemberIds(db, c.workspaceId, c.id),
    dmReadOnlyReasons(db, c.workspaceId, [c]),
  ]);
  return toChannelDto(c, ids, ro.get(c.id) ?? null);
}

/**
 * CH-06 (08 D-CH06) 1:1 DM 읽기 전용 판단 — 이 함수 하나로만 한다.
 * 멤버가 정확히 2명인 'dm'에서 한 사람이라도 이 워크스페이스의 활성 멤버가 아니면 읽기 전용이다.
 * 비활성화(ADM-02)가 나가기(WS-06)보다 우선한다. 나에게 보내기(멤버 1명)와 그룹 DM은 해당하지 않는다.
 * 이유는 보는 사람과 무관하다: 활성 멤버 쪽에서 보면 항상 "상대"의 상태다
 */
export async function dmReadOnlyReasons(
  db: DbOrTx,
  wid: string,
  cs: Array<Pick<ChannelRow, 'id' | 'type'>>,
): Promise<Map<string, ConversationReadOnlyReason>> {
  const out = new Map<string, ConversationReadOnlyReason>();
  const ids = cs.filter((c) => c.type === 'dm').map((c) => c.id);
  if (ids.length === 0) return out;
  const rows = await db
    .select({ channelId: channelMembers.channelId, status: workspaceMembers.status })
    .from(channelMembers)
    .leftJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, channelMembers.workspaceId),
        eq(workspaceMembers.userId, channelMembers.userId),
      ),
    )
    .where(
      and(
        eq(channelMembers.workspaceId, wid),
        inArray(channelMembers.channelId, ids),
        isNull(channelMembers.leftAt),
      ),
    );
  const byChannel = new Map<string, Array<string | null>>();
  for (const r of rows)
    byChannel.set(r.channelId, [...(byChannel.get(r.channelId) ?? []), r.status]);
  for (const [cid, statuses] of byChannel) {
    if (statuses.length !== 2) continue;
    if (statuses.includes('deactivated')) out.set(cid, 'peer_deactivated');
    else if (statuses.some((s) => s !== 'active')) out.set(cid, 'peer_left');
  }
  return out;
}

/**
 * CH-06 쓰기 가드: 보내기·답글·첨부(writeMessage), 편집, 리액션 추가가 모두 거친다.
 * 대화방은 보이므로 404가 아니라 403 CONVERSATION_READ_ONLY (details.reason)
 */
export async function assertConversationWritable(
  db: DbOrTx,
  wid: string,
  c: Pick<ChannelRow, 'id' | 'type'>,
): Promise<void> {
  if (c.type !== 'dm') return;
  const reason = (await dmReadOnlyReasons(db, wid, [c])).get(c.id);
  if (reason)
    throw new DomainError(
      'CONVERSATION_READ_ONLY',
      reason === 'peer_deactivated'
        ? '비활성화된 멤버와의 대화는 읽기만 할 수 있습니다'
        : '워크스페이스를 나간 멤버와의 대화는 읽기만 할 수 있습니다',
      { reason },
    );
}

/**
 * CH-06 uid의 상태(활성·비활성화·나감)가 바뀐 뒤 같은 트랜잭션에서 부른다:
 * uid가 들어 있는 1:1 DM마다 바뀐 readOnlyReason을 channel.updated로 알린다 (상대가 받는다)
 */
export async function emitDmReadOnlyChanged(
  tx: DbOrTx,
  events: EventBuffer,
  wid: string,
  uid: string,
): Promise<void> {
  const dms = await tx
    .select({ c: channels })
    .from(channelMembers)
    .innerJoin(channels, eq(channels.id, channelMembers.channelId))
    .where(
      and(
        eq(channelMembers.workspaceId, wid),
        eq(channelMembers.userId, uid),
        isNull(channelMembers.leftAt),
        eq(channels.workspaceId, wid),
        eq(channels.type, 'dm'),
      ),
    );
  const pairs = dms.map((d) => d.c);
  if (pairs.length === 0) return;
  const ids = pairs.map((c) => c.id);
  const [members, ro] = await Promise.all([
    dmMemberMap(tx, wid, ids),
    dmReadOnlyReasons(tx, wid, pairs),
  ]);
  for (const c of pairs) {
    if ((members.get(c.id) ?? []).length !== 2) continue;
    events.emit(
      wid,
      'channel.updated',
      { kind: 'channel', channelId: c.id },
      { channel: toChannelDto(c, members.get(c.id) ?? [], ro.get(c.id) ?? null) },
    );
  }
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
