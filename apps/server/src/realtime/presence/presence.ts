import { TIMINGS, type PresenceState } from '@weave/shared';
import type { Redis } from 'ioredis';

// 프레즌스 (PRES-01, 04 §8.6, 05 §5). 실시간 상태는 Redis에만 있다. 수동 자리비움은 users.presence_manual이 원본이고
// Redis presence:manual:{uid}에 함께 둔다(계산할 때 DB를 읽지 않으려고).

export interface ConnPresence {
  clientType: 'web' | 'desktop' | 'unknown';
  state: 'active' | 'idle' | 'hidden';
  focusWid: string | null;
  focusChannelId: string | null;
  /** 마지막 입력·포커스 시각 (ms) */
  lastActiveAt: number;
  /** 게이트웨이가 마지막으로 살아 있다고 확인한 시각 (heartbeat마다) */
  seenAt: number;
  /** NOTI-04 이 연결의 OS 알림 권한 (focus 프레임). granted인 연결에만 알림을 보낸다 */
  notifyPermission?: 'granted' | 'denied' | 'default';
  /** 연결된 시각 (사용자당 동시 연결 상한을 넘으면 가장 오래된 것부터 끊는다) */
  connectedAt?: number;
  /** 연결이 끊긴 시각. 30초 유예 동안은 끊기기 전 상태로 계산한다 */
  closedAt?: number;
}

export const presenceConnKey = (uid: string) => `presence:conn:${uid}`;
export const presenceManualKey = (uid: string) => `presence:manual:${uid}`;
/** 상태가 바뀌었을 수 있음을 알리는 Pub/Sub 채널. 값은 userId (게이트웨이가 다시 계산한다) */
export const PRESENCE_CHANNEL = 'presence';
/** 연결 항목 TTL: heartbeat(30초) 3번을 놓치면 죽은 연결로 본다 */
export const PRESENCE_CONN_TTL_SEC = 90;

export function computePresence(
  conns: ConnPresence[],
  manualAway: boolean,
  now = Date.now(),
): PresenceState {
  const live = conns.filter(
    (c) =>
      now - c.seenAt < PRESENCE_CONN_TTL_SEC * 1000 &&
      (c.closedAt === undefined || now - c.closedAt < TIMINGS.presenceOfflineGraceMs),
  );
  if (live.length === 0) return 'offline';
  if (manualAway) return 'away';
  const lastActive = Math.max(...live.map((c) => c.lastActiveAt));
  return now - lastActive < TIMINGS.presenceAwayAfterMs ? 'online' : 'away';
}

export async function readPresence(
  redis: Redis,
  userIds: string[],
  now = Date.now(),
): Promise<Map<string, { presence: PresenceState; manualAway: boolean }>> {
  const out = new Map<string, { presence: PresenceState; manualAway: boolean }>();
  if (userIds.length === 0) return out;
  const pipe = redis.pipeline();
  for (const uid of userIds) pipe.hgetall(presenceConnKey(uid)).get(presenceManualKey(uid));
  const res = (await pipe.exec()) ?? [];
  userIds.forEach((uid, i) => {
    const hash = (res[i * 2]?.[1] ?? {}) as Record<string, string>;
    const manualAway = res[i * 2 + 1]?.[1] === 'away';
    const conns = Object.values(hash).flatMap((raw) => {
      try {
        return [JSON.parse(raw) as ConnPresence];
      } catch {
        return [];
      }
    });
    out.set(uid, { presence: computePresence(conns, manualAway, now), manualAway });
  });
  return out;
}

export async function writeConnPresence(
  redis: Redis,
  uid: string,
  connId: string,
  entry: ConnPresence,
): Promise<void> {
  await redis
    .multi()
    .hset(presenceConnKey(uid), connId, JSON.stringify(entry))
    .expire(presenceConnKey(uid), PRESENCE_CONN_TTL_SEC)
    .exec();
}

export async function removeConnPresence(redis: Redis, uid: string, connId: string) {
  await redis.hdel(presenceConnKey(uid), connId);
}

export async function setManualAway(redis: Redis, uid: string, away: boolean) {
  if (away) await redis.set(presenceManualKey(uid), 'away');
  else await redis.del(presenceManualKey(uid));
}

export async function signalPresence(redis: Redis, uid: string) {
  await redis.publish(PRESENCE_CHANNEL, uid);
}

/** 살아 있는 연결 항목 (heartbeat 90초 안, 끊기지 않음). 연결 상한 계산용 */
export async function liveConnections(
  redis: Redis,
  uid: string,
  now = Date.now(),
): Promise<Array<{ connId: string; connectedAt: number }>> {
  const hash = await redis.hgetall(presenceConnKey(uid));
  return Object.entries(hash).flatMap(([connId, raw]) => {
    try {
      const c = JSON.parse(raw) as ConnPresence;
      return c.closedAt === undefined && now - c.seenAt < PRESENCE_CONN_TTL_SEC * 1000
        ? [{ connId, connectedAt: c.connectedAt ?? c.seenAt }]
        : [];
    } catch {
      return [];
    }
  });
}

/** 살아 있는 연결 항목 전체 (NOTI-04 알림을 띄울 한 곳 고르기) */
export async function liveConnectionEntries(
  redis: Redis,
  uid: string,
  now = Date.now(),
): Promise<Array<{ connId: string; entry: ConnPresence }>> {
  const hash = await redis.hgetall(presenceConnKey(uid));
  return Object.entries(hash).flatMap(([connId, raw]) => {
    try {
      const entry = JSON.parse(raw) as ConnPresence;
      return entry.closedAt === undefined && now - entry.seenAt < PRESENCE_CONN_TTL_SEC * 1000
        ? [{ connId, entry }]
        : [];
    } catch {
      return [];
    }
  });
}
