import { z } from 'zod';
import { LIMITS } from '../constants/limits.js';
import { ChannelDto } from './channels.js';
import { UserDto } from './users.js';

// 빠른 전환기 서버 보강 (SRCH-03). 클라이언트가 사이드바 데이터로 먼저 매칭하고 이 결과로 보강한다.
// "최근 방문한 대화방"은 서버에 두지 않는다 (클라이언트 로컬 저장, 기기별)

/** GET /quick-switch?q=&limit= */
export const QuickSwitchQuery = z.object({
  q: z.string().trim().min(1).max(80),
  limit: z.coerce.number().int().min(1).max(50).default(LIMITS.quickSwitchLimit),
});
export type QuickSwitchQuery = z.input<typeof QuickSwitchQuery>;

export const QuickSwitchItem = z.discriminatedUnion('kind', [
  /** 접근할 수 있는 채널 (공개 채널은 참여하지 않았어도 나온다) · 내 DM/그룹 DM */
  z.object({ kind: z.literal('channel'), channel: ChannelDto, joined: z.boolean() }),
  /** 사람. 고르면 DM을 연다 (dmChannelId가 있으면 그 DM으로 바로 이동) */
  z.object({ kind: z.literal('user'), user: UserDto, dmChannelId: z.uuid().nullable() }),
]);
export type QuickSwitchItem = z.infer<typeof QuickSwitchItem>;

export const QuickSwitchResponse = z.object({ items: z.array(QuickSwitchItem) });
export type QuickSwitchResponse = z.infer<typeof QuickSwitchResponse>;
