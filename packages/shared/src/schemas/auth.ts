import { z } from 'zod';
import { MeDto } from './users.js';

/** POST /auth/login (AUTH-02). Entra 연결 전까지 더미 계정 로그인 */
export const LoginBody = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(200),
  clientType: z.enum(['web', 'desktop']).default('web'),
  /** AUTH-06 브라우저 시간대. 사용자가 시간대를 직접 바꾼 적이 없으면 이 값으로 맞춘다 */
  timezone: z.string().min(1).max(64).optional(),
});
export type LoginBody = z.input<typeof LoginBody>;

/** 로그인·토큰 갱신 응답. Refresh 토큰은 HttpOnly 쿠키로만 주고 본문에는 넣지 않는다 */
export const SessionResponse = z.object({
  accessToken: z.string(),
  accessTokenExpiresAt: z.iso.datetime(),
  user: MeDto,
});
export type SessionResponse = z.infer<typeof SessionResponse>;

export const SessionDto = z.object({
  id: z.uuid(),
  clientType: z.enum(['web', 'desktop']),
  userAgent: z.string().nullable(),
  ip: z.string().nullable(),
  lastSeenAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  current: z.boolean(),
});
export type SessionDto = z.infer<typeof SessionDto>;

export const RealtimeTicketResponse = z.object({ ticket: z.string(), expiresAt: z.iso.datetime() });
export type RealtimeTicketResponse = z.infer<typeof RealtimeTicketResponse>;
