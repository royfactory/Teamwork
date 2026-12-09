import { z } from 'zod';
import { LIMITS } from '../constants/limits.js';
import { NotificationPayload } from '../schemas/notifications.js';
import { PresenceState } from '../schemas/presence.js';

// WebSocket 프레임 (04 §7.2). 서버 → 클라이언트 이벤트 본문 타입은 catalog.ts의 WeaveEvent

const Subscribe = z.object({
  t: z.literal('subscribe'),
  cursors: z.record(z.uuid(), z.number().int().nonnegative()),
});
const Pong = z.object({ t: z.literal('pong') });

/** PRES-02 입력 중. 클라이언트는 입력하는 동안 3초 간격으로 보낸다 (TIMINGS.typingSendIntervalMs) */
const Typing = z.object({
  t: z.literal('typing'),
  wid: z.uuid(),
  channelId: z.uuid(),
  /** 스레드 입력창이면 루트 ID */
  threadRootId: z.uuid().nullable().optional(),
});
/**
 * PRES-01 화면에 보이는 사용자만 구독한다(전체 교체). 보낼 때마다 이전 목록을 대체하고,
 * 서버는 새로 들어온 사용자의 현재 상태를 presence ephemeral로 바로 한 번 보낸다
 */
const PresenceWatch = z.object({
  t: z.literal('presence.watch'),
  userIds: z.array(z.uuid()).max(LIMITS.presenceWatchMax),
});
/** PRES-01 활동 상태 · 알림 억제 판단(04 §8.5)용 현재 포커스 */
const Focus = z.object({
  t: z.literal('focus'),
  state: z.enum(['active', 'idle', 'hidden']),
  wid: z.uuid().nullable().optional(),
  channelId: z.uuid().nullable().optional(),
  /** NOTI-04 알림을 띄울 한 곳을 고를 때 쓴다 (데스크톱 > 웹). 없으면 web으로 본다 */
  clientType: z.enum(['web', 'desktop']).optional(),
  /** NOTI-04 이 클라이언트의 OS 알림 권한. granted가 아니면 이 연결에는 notification을 보내지 않는다 */
  notifyPermission: z.enum(['granted', 'denied', 'default']).optional(),
});

/** 클라이언트 → 서버 프레임 (04 §7.2) */
export const ClientFrame = z.discriminatedUnion('t', [
  Subscribe,
  Pong,
  Typing,
  PresenceWatch,
  Focus,
]);
export type ClientFrame = z.infer<typeof ClientFrame>;

/** 기록하지 않는 실시간 신호 (seq 없음, 다시 받을 수 없음) */
export const EPHEMERAL_PAYLOADS = {
  /** PRES-02 받은 쪽은 5초(TIMINGS.typingExpireMs) 동안 새 신호가 없으면 표시를 지운다. 본인 신호는 오지 않는다 */
  typing: z.object({
    channelId: z.uuid(),
    threadRootId: z.uuid().nullable(),
    userId: z.uuid(),
  }),
  /** PRES-01 presence.watch 중인 사용자의 상태 변화 (+ watch 직후 현재 상태 1회) */
  presence: z.object({ userId: z.uuid(), presence: PresenceState }),
  /**
   * NOTI-04 띄울 알림 (그 사용자의 연결 중 한 곳에만). wid는 알림의 워크스페이스.
   * 받은 클라이언트는 OS 알림을 띄우고, 누르면 data.channelId / messageId로 이동한다
   */
  notification: NotificationPayload,
} as const;
export type EphemeralType = keyof typeof EPHEMERAL_PAYLOADS;
export type EphemeralPayload<T extends EphemeralType> = z.infer<(typeof EPHEMERAL_PAYLOADS)[T]>;
export type EphemeralFrame = {
  [T in EphemeralType]: {
    t: 'ephemeral';
    /** typing·notification은 그 워크스페이스, presence는 사용자 단위라 null */
    wid: string | null;
    type: T;
    data: EphemeralPayload<T>;
  };
}[EphemeralType];

export type ServerFrame =
  | { t: 'hello'; connectionId: string; heartbeatMs: number }
  | { t: 'event'; wid: string; seq: number; type: string; data: unknown }
  | EphemeralFrame
  | { t: 'ready'; cursors: Record<string, number> }
  | { t: 'resync_required'; wid: string }
  | { t: 'ping' }
  /**
   * frame: 어느 클라이언트 프레임에 대한 오류인지 (`subscribe`, `typing` …). 없으면 subscribe로 본다(M1 호환).
   * 클라이언트는 subscribe의 RATE_LIMITED에만 재구독한다
   */
  | { t: 'error'; code: string; message: string; frame?: string };
