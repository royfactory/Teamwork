import { channelMembers, workspaceEventCounters, workspaceMembers, type Database } from '@weave/db';
import type { Audience } from '@weave/shared';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

// RT-03 델타 동기화 규칙 (04 §7.5). Gateway 재전송(subscribe)과 REST 폴백(GET /sync)이 같은 코드를 쓴다:
// 구독 범위(활성 워크스페이스 + 현재 채널 멤버십), 이벤트 읽기, 보관 기간·1만 건 판정, 연결별 권한 필터.

/** Redis로 받은(또는 DB에서 읽은) 기록 이벤트 */
export interface WireEvent {
  wid: string;
  seq: number;
  type: string;
  audience: Audience;
  data: unknown;
}

/** 따라잡을 이벤트가 이보다 많으면 전체 재로딩 (§7.5 4) */
export const MAX_REPLAY = 10_000;
/** 재전송은 이 크기로 나눠 읽는다 (메모리·이벤트 루프 점유 제한) */
export const REPLAY_PAGE = 500;

/** 한 사용자가 이벤트를 받는 범위: 워크스페이스별 현재 마지막 seq와 활성 멤버인 대화방 */
export interface ViewerScope {
  wid: string;
  lastSeq: number;
  channels: Set<string>;
}

/** 활성 멤버인 워크스페이스와 그 안의 현재 채널 멤버십 (권한은 **현재** 멤버십으로 거른다) */
export async function loadViewerScopes(db: Database, userId: string): Promise<ViewerScope[]> {
  const wss = await db
    .select({ wid: workspaceMembers.workspaceId, lastSeq: workspaceEventCounters.lastSeq })
    .from(workspaceMembers)
    .innerJoin(
      workspaceEventCounters,
      eq(workspaceEventCounters.workspaceId, workspaceMembers.workspaceId),
    )
    .where(and(eq(workspaceMembers.userId, userId), eq(workspaceMembers.status, 'active')));
  const wids = wss.map((w) => w.wid);
  const memberships = wids.length
    ? await db
        .select({ wid: channelMembers.workspaceId, cid: channelMembers.channelId })
        .from(channelMembers)
        .where(
          and(
            eq(channelMembers.userId, userId),
            inArray(channelMembers.workspaceId, wids),
            isNull(channelMembers.leftAt),
          ),
        )
    : [];
  return wss.map(({ wid, lastSeq }) => ({
    wid,
    lastSeq: Number(lastSeq),
    channels: new Set(memberships.filter((m) => m.wid === wid).map((m) => m.cid)),
  }));
}

/**
 * 커서에서 시작할 수 있는가. 1만 건을 넘으면 resync (seq는 워크스페이스 안에서 연속이다).
 *
 * `ahead`(커서 > 서버 seq, 09 §6.1·§7.3): 정상 운영에서는 생길 수 없다 → DB 복구·손실 있는 장애 조치로 보고 resync.
 * 오탐이 없는 이유 — `upTo`는 클라이언트가 커서를 보낸 **뒤에** primary에서 새로 읽은 committed 값 이상이어야 한다:
 *  1. 이벤트 seq는 `workspace_event_counters` 증가와 같은 트랜잭션에서 정해지고, PUBLISH·재전송·/sync는 모두 커밋 **뒤에**만
 *     이벤트를 내보낸다. 그래서 클라이언트가 가진 커서 N은 이미 커밋된 카운터 값(≥ N)이다.
 *  2. 클라이언트는 N을 받은 뒤에 subscribe·/sync를 보내고, 서버는 그 요청을 받은 뒤 새 문장(READ COMMITTED)으로
 *     카운터를 읽는다(`loadViewerScopes`). 그 문장은 N을 만든 커밋 이후에 시작하므로 반드시 ≥ N을 본다.
 *  3. Gateway는 여기에 정렬기 위치(`next - 1`, 이미 받은 커밋된 이벤트)와의 max를 쓴다 — 더 커질 뿐이다.
 * 지켜야 할 것: 이 값을 읽기 복제본·캐시·요청 전에 잡은 스냅샷에서 가져오면 안 된다(1·2가 깨진다)
 */
export function replayStart(
  cursor: number,
  upTo: number,
): 'up_to_date' | 'resync' | 'replay' | 'ahead' {
  if (cursor > upTo) return 'ahead';
  if (cursor === upTo) return 'up_to_date';
  return upTo - cursor > MAX_REPLAY ? 'resync' : 'replay';
}

/** (from, upTo] 구간의 기록 이벤트를 seq 순으로 최대 limit건 */
export async function readEvents(
  db: Database,
  wid: string,
  from: number,
  upTo: number,
  limit: number = REPLAY_PAGE,
): Promise<WireEvent[]> {
  const rows = (
    await db.execute<{
      seq: string;
      type: string;
      audience_kind: string;
      audience_id: string | null;
      payload: unknown;
    }>(sql`
      SELECT seq, type, audience_kind, audience_id, payload FROM events
       WHERE workspace_id = ${wid} AND seq > ${from} AND seq <= ${upTo} ORDER BY seq LIMIT ${limit}`)
  ).rows;
  return rows.map((r) => ({
    wid,
    seq: Number(r.seq),
    type: r.type,
    audience: toAudience(r.audience_kind, r.audience_id),
    data: r.payload,
  }));
}

/** 커서 바로 다음 이벤트가 없으면 보관 기간(48시간)이 지나 앞부분이 사라진 것 → 전체 재로딩 */
export const retentionLost = (cursor: number, firstPage: WireEvent[]) =>
  firstPage.length === 0 || firstPage[0]!.seq !== cursor + 1;

/**
 * 이 사용자에게 보낼 이벤트인가 (Gateway 전달과 REST 동기화 공통). `channels`를 갱신한다:
 * 나를 넣은 `channel.member_joined`는 그 채널을 먼저 넣고, 나를 뺀 `channel.member_left`는 이 이벤트까지 보낸 뒤 뺀다.
 * 나 자신이 대상인 멤버십 이벤트는 현재 멤버십과 무관하게 보낸다(끊긴 동안 나간 채널을 지울 수 있게). 페이로드는 채널 DTO와 userIds뿐이다
 */
export function admitEvent(userId: string, channels: Set<string>, e: WireEvent): boolean {
  const data = e.data as { userIds?: string[]; channel?: { id: string } };
  const joinedMe = e.type === 'channel.member_joined' && !!data.userIds?.includes(userId);
  const leftMe = e.type === 'channel.member_left' && !!data.userIds?.includes(userId);
  if (joinedMe && data.channel) channels.add(data.channel.id);
  const allowed =
    joinedMe ||
    leftMe ||
    e.audience.kind === 'workspace' ||
    (e.audience.kind === 'channel' && channels.has(e.audience.channelId)) ||
    (e.audience.kind === 'user' && e.audience.userId === userId);
  if (leftMe && data.channel) channels.delete(data.channel.id);
  return allowed;
}

export function toAudience(kind: string, id: string | null): Audience {
  return kind === 'channel'
    ? { kind: 'channel', channelId: id! }
    : kind === 'user'
      ? { kind: 'user', userId: id! }
      : { kind: 'workspace' };
}
