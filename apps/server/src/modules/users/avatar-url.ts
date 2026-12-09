import { createHmac, timingSafeEqual } from 'node:crypto';
import { AVATAR_SIZES, TIMINGS } from '@weave/shared';

// AUTH-06 아바타 URL. `<img>`는 Bearer 헤더를 보낼 수 없으므로, 버전·만료가 들어간 경로에 HMAC 서명을 붙인 URL을 준다.
// 만료는 하루 단위로 내림한 날 + 2일: 같은 날에는 같은 URL(브라우저 캐시 유지), 받은 뒤 최소 24시간·최대 48시간 유효.
// 서명은 같은 워크스페이스 멤버에게만 주는 값이고, 버전이 바뀌거나(새 아바타) 만료되면 예전 URL로는 볼 수 없다

/** 만료 단위(하루, TIMINGS.avatarUrlBucketMs)와 내림한 시각에 더하는 단위 수 → 최대 유효 기간 2단위 */
const BUCKET_SEC = TIMINGS.avatarUrlBucketMs / 1000;
const EXPIRY_BUCKETS = 2;
const MAX_TTL_SEC = EXPIRY_BUCKETS * BUCKET_SEC;
let cfg: { baseUrl: string; key: Buffer } | null = null;
let iconKey: Buffer | null = null;

/** 역할 시작 시 한 번 (api, worker). JWT 키에서 용도를 나눠 키를 만든다 */
export function configureAvatarUrls(baseUrl: string, jwtSecret: string) {
  cfg = {
    baseUrl: baseUrl.replace(/\/$/, ''),
    key: createHmac('sha256', jwtSecret).update('weave:avatar-url:v2').digest(),
  };
  iconKey = null;
}

/** 이 시각에 발급하는 URL의 만료 (epoch 초) */
export const avatarUrlExpiry = (nowMs = Date.now()) =>
  (Math.floor(nowMs / 1000 / BUCKET_SEC) + EXPIRY_BUCKETS) * BUCKET_SEC;

export const avatarSig = (uid: string, version: number, size: number, exp: number) =>
  createHmac('sha256', cfg!.key)
    .update(`${uid}:${version}:${size}:${exp}`)
    .digest('base64url')
    .slice(0, 32);

export function verifyAvatarSig(
  uid: string,
  version: number,
  size: number,
  exp: number,
  sig: string,
  nowMs = Date.now(),
): boolean {
  if (!cfg || !Number.isInteger(exp)) return false;
  const now = nowMs / 1000;
  // 지났거나, 우리가 발급할 수 없는 먼 미래(위조)면 거절
  if (exp <= now || exp - now > MAX_TTL_SEC + 60) return false;
  const want = Buffer.from(avatarSig(uid, version, size, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

export function avatarUrls(
  u: { id: string; avatarKey: string | null; avatarVersion: number },
  nowMs = Date.now(),
) {
  if (!cfg || !u.avatarKey) return null;
  const exp = avatarUrlExpiry(nowMs);
  const url = (size: number) =>
    `${cfg!.baseUrl}/avatars/${u.id}/${u.avatarVersion}/${size}.webp?exp=${exp}&sig=${avatarSig(u.id, u.avatarVersion, size, exp)}`;
  const [s32, s72, s192] = AVATAR_SIZES.map(url) as [string, string, string];
  return { s32, s72, s192, expiresAt: new Date(exp * 1000).toISOString() };
}

// ── WS-05 워크스페이스 아이콘: 아바타와 같은 만료 규칙, 용도를 나눈 다른 키로 서명한다 ──

const iconKeyOf = () => {
  if (!cfg) return null;
  iconKey ??= createHmac('sha256', cfg.key).update('weave:workspace-icon-url:v1').digest();
  return iconKey;
};

export const workspaceIconSig = (wid: string, version: number, size: number, exp: number) =>
  createHmac('sha256', iconKeyOf()!)
    .update(`${wid}:${version}:${size}:${exp}`)
    .digest('base64url')
    .slice(0, 32);

export function verifyWorkspaceIconSig(
  wid: string,
  version: number,
  size: number,
  exp: number,
  sig: string,
  nowMs = Date.now(),
): boolean {
  if (!iconKeyOf() || !Number.isInteger(exp)) return false;
  const now = nowMs / 1000;
  if (exp <= now || exp - now > MAX_TTL_SEC + 60) return false;
  const want = Buffer.from(workspaceIconSig(wid, version, size, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

export function workspaceIconUrls(
  w: { id: string; iconKey: string | null; iconVersion: number },
  nowMs = Date.now(),
) {
  if (!cfg || !w.iconKey) return null;
  const exp = avatarUrlExpiry(nowMs);
  const url = (size: number) =>
    `${cfg!.baseUrl}/workspace-icons/${w.id}/${w.iconVersion}/${size}.webp?exp=${exp}&sig=${workspaceIconSig(w.id, w.iconVersion, size, exp)}`;
  const [s32, s72, s192] = AVATAR_SIZES.map(url) as [string, string, string];
  return { s32, s72, s192, expiresAt: new Date(exp * 1000).toISOString() };
}
