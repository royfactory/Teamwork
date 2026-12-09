import { createHmac, timingSafeEqual } from 'node:crypto';

// NOTI-06 이메일 수신 거부 토큰 = "{userId}.{workspaceId}.{HMAC}" (테이블 없이, 별도 비밀값 WEAVE_EMAIL_UNSUBSCRIBE_SECRET)

const sign = (secret: string, uid: string, wid: string) =>
  createHmac('sha256', secret).update(`unsubscribe:${uid}:${wid}`).digest('base64url');

export const unsubscribeToken = (secret: string, uid: string, wid: string) =>
  `${uid}.${wid}.${sign(secret, uid, wid)}`;

export function verifyUnsubscribeToken(
  secret: string,
  token: string,
): { uid: string; wid: string } | null {
  const [uid, wid, sig, extra] = token.split('.');
  if (!uid || !wid || !sig || extra !== undefined) return null;
  const want = Buffer.from(sign(secret, uid, wid));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? { uid, wid } : null;
}
