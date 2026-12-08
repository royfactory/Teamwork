import { z } from 'zod';
import { LIMITS } from '../constants/limits.js';
import { EmojiShortcode } from './doc.js';

// 프레즌스 · 상태 메시지 (PRES-01, PRES-03). 사용자 단위(모든 워크스페이스 공통)

export const PresenceState = z.enum(['online', 'away', 'offline']);
export type PresenceState = z.infer<typeof PresenceState>;

/** PUT /me/presence (PRES-01 수동 자리비움). auto = 자동 판단으로 되돌림 */
export const SetPresenceBody = z.object({ manual: z.enum(['away', 'auto']) });
export type SetPresenceBody = z.infer<typeof SetPresenceBody>;

export const PresenceDto = z.object({
  userId: z.uuid(),
  presence: PresenceState,
  /** 수동 자리비움 중인가 */
  manualAway: z.boolean(),
});
export type PresenceDto = z.infer<typeof PresenceDto>;

/**
 * PUT /me/status (PRES-03). 만료 프리셋(30분, 오늘, 이번 주…)은 클라이언트가 **사용자 시간대 기준**으로
 * expiresAt을 계산해서 보낸다. null = 지우지 않음. 이미 지난 시각은 서버가 400으로 거절한다
 */
export const SetStatusBody = z
  .object({
    emoji: EmojiShortcode.nullable(),
    text: z.string().trim().max(LIMITS.statusTextMaxLength),
    expiresAt: z.iso.datetime().nullable(),
  })
  .refine((b) => b.emoji !== null || b.text.length > 0, '이모지나 문구 중 하나는 있어야 합니다');
export type SetStatusBody = z.infer<typeof SetStatusBody>;
// 응답은 MeDto. 변경은 user.updated(워크스페이스 전체)로 퍼진다. DELETE /me/status → MeDto
