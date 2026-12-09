import type { Redis } from 'ioredis';
import { DomainError } from '../errors/domain-error.js';

/**
 * 고정 구간 카운터 (ADM-04). 넘으면 429 + Retry-After.
 * 구간 시작(SET NX EX)과 증가(INCR)를 MULTI 하나로 보내서, 만료 없는 키가 남지 않는다
 */
export async function hit(
  redis: Redis,
  key: string,
  windowSec: number,
): Promise<{ count: number; ttl: number }> {
  const res = (await redis
    .multi()
    .set(key, 0, 'EX', windowSec, 'NX')
    .incr(key)
    .ttl(key)
    .exec()) as [[Error | null, unknown], [Error | null, number], [Error | null, number]];
  const err = res.find(([e]) => e)?.[0];
  if (err) throw err;
  return { count: res[1][1], ttl: res[2][1] };
}

/**
 * 이벤트·시스템 메시지를 만드는 쓰기 경로의 사용자별 한도 (ADM-04). [한도, 구간(초)]
 * 메시지 전송·편집은 초당 5건(컨트롤러에서 직접)
 */
export const WRITE_LIMITS = {
  'channel-create': [20, 60],
  'dm-open': [30, 60],
  'channel-add-members': [30, 60],
  'workspace-create': [5, 3600],
  'me-update': [20, 60],
  'ws-ticket': [30, 60],
  /** MSG-03 @channel/@here가 든 전송·편집 */
  'mention-broadcast': [5, 60],
  /** MSG-07 리액션 추가·취소 */
  reaction: [30, 10],
  /** MSG-10 임시 저장 (클라이언트는 1초 디바운스) */
  draft: [60, 60],
  /** WS-03 이메일 초대 요청 · 초대 링크 생성 */
  'invite-create': [20, 3600],
  /** WS-03 초대 확인·수락 (토큰 추측 방지) */
  'invite-accept': [30, 60],
  /** FILE-01 업로드 준비 */
  'file-upload': [60, 60],
  /** FILE-02/03 서명 URL 발급 */
  'file-urls': [120, 60],
  /** AUTH-06 아바타 바꾸기 */
  avatar: [10, 3600],
  /** SRCH-01 검색 */
  search: [60, 60],
  /** RT-03 GET /sync (WebSocket을 쓸 수 없을 때의 폴백 폴링) */
  sync: [120, 60],
  /** NOTI-04 Web Push 구독 */
  'push-subscribe': [20, 3600],
  /** NOTI-06 수신 거부 (토큰 추측 방지, IP 기준) */
  unsubscribe: [30, 60],
  /** WS-05 워크스페이스 설정 변경 */
  'workspace-settings': [30, 60],
  /** WS-05 slug → 워크스페이스 (slug 추측 방지) */
  'slug-resolve': [60, 60],
  /** ADM-01/02 역할 변경·비활성화·소유권 이전 */
  'member-admin': [60, 60],
  /** PRES-01, PRES-03 상태·자리비움 */
  'presence-update': [30, 60],
} as const satisfies Record<string, readonly [number, number]>;

export function limitWrite(redis: Redis, scope: keyof typeof WRITE_LIMITS, userId: string) {
  const [limit, windowSec] = WRITE_LIMITS[scope];
  return rateLimit(redis, scope, userId, limit, windowSec);
}

/** n만큼 올린다 (한 요청에 수신자 여러 명 등). 구간 시작은 hit()와 같다 */
export async function hitBy(
  redis: Redis,
  key: string,
  n: number,
  windowSec: number,
): Promise<{ count: number; ttl: number }> {
  const res = (await redis
    .multi()
    .set(key, 0, 'EX', windowSec, 'NX')
    .incrby(key, n)
    .ttl(key)
    .exec()) as [[Error | null, unknown], [Error | null, number], [Error | null, number]];
  const err = res.find(([e]) => e)?.[0];
  if (err) throw err;
  return { count: res[1][1], ttl: res[2][1] };
}

export async function rateLimit(
  redis: Redis,
  scope: string,
  key: string,
  limit: number,
  windowSec: number,
) {
  const { count, ttl } = await hit(redis, `rl:${scope}:${key}`, windowSec);
  if (count > limit) {
    throw new DomainError('RATE_LIMITED', undefined, undefined, {
      'retry-after': String(ttl > 0 ? ttl : windowSec),
    });
  }
}
