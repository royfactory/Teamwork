import { z } from 'zod';
import { LIMITS, WEEKDAYS } from '../constants/limits.js';

// 알림 설정 · 방해금지 · Web Push · 이메일 알림 (NOTI-03 ~ 06)

// ── 알림 설정 (NOTI-03) ──────────────────────────────────

/** 워크스페이스별 전역 설정 (05 workspace_members.notify_default) */
export const NotifyDefault = z.enum(['all', 'mentions', 'none']);
export type NotifyDefault = z.infer<typeof NotifyDefault>;
export const NotifyThreads = z.enum(['all', 'mentions']);
export type NotifyThreads = z.infer<typeof NotifyThreads>;

/** GET /workspaces/:wid/me/notifications · PATCH 응답 */
export const NotificationPrefsDto = z.object({
  /** 모든 새 메시지 / 멘션·DM·키워드만(기본값) / 받지 않음. 대화방별 덮어쓰기는 PATCH /channels/:cid/me의 notify */
  notifyDefault: NotifyDefault,
  /** 팔로우한 스레드의 모든 답글(기본값) / 멘션만 */
  notifyThreads: NotifyThreads,
  /** 키워드 알림 (최대 20개). 대소문자를 가리지 않고 단어 일부도 맞는다 */
  keywords: z.array(z.string()),
  /** NOTI-06 이메일 알림 (기본 켜짐) */
  emailNotify: z.boolean(),
});
export type NotificationPrefsDto = z.infer<typeof NotificationPrefsDto>;

const Keyword = z.string().trim().min(1).max(LIMITS.notifyKeywordMaxLength);

/** PATCH /workspaces/:wid/me/notifications — 바꿀 값만. keywords는 전체 교체(중복은 대소문자 무시로 합친다) */
export const UpdateNotificationPrefsBody = z
  .object({
    notifyDefault: NotifyDefault,
    notifyThreads: NotifyThreads,
    keywords: z
      .array(Keyword)
      .max(LIMITS.notifyKeywordsMax)
      .transform((ks) => [...new Map(ks.map((k) => [k.toLowerCase(), k])).values()]),
    emailNotify: z.boolean(),
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, '바꿀 값이 없습니다');
export type UpdateNotificationPrefsBody = z.infer<typeof UpdateNotificationPrefsBody>;

/** GET /me/preferences · PATCH 응답 — 사용자 단위(모든 워크스페이스 공통) 설정 (05 users.preferences) */
export const UserPreferencesDto = z.object({
  /** NOTI-03 알림 소리 (기본 켜짐) */
  notifySound: z.boolean(),
  /** NOTI-04 알림에 본문 미리보기를 보여줄지 (기본 보여줌) */
  notifyShowPreview: z.boolean(),
});
export type UserPreferencesDto = z.infer<typeof UserPreferencesDto>;

export const UpdateUserPreferencesBody = UserPreferencesDto.partial().refine(
  (b) => Object.keys(b).length > 0,
  '바꿀 값이 없습니다',
);
export type UpdateUserPreferencesBody = z.infer<typeof UpdateUserPreferencesBody>;

// ── 방해금지 (NOTI-05) ────────────────────────────────────

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM 형식이어야 합니다');

/**
 * 요일별 방해금지 시간대 [시작, 끝] — 사용자 시간대 기준. 끝이 시작보다 이르면 다음 날로 넘어간다
 * (예: 평일 ["22:00","08:00"]). 05 users.dnd_schedule과 같은 모양
 */
export const DndSchedule = z
  .partialRecord(z.enum(WEEKDAYS), z.tuple([HHMM, HHMM]))
  .refine(
    (s) => Object.values(s).every((r) => !r || r[0] !== r[1]),
    '시작과 끝이 같을 수 없습니다',
  );
export type DndSchedule = z.infer<typeof DndSchedule>;

/** GET /me/dnd · PUT/DELETE 응답 */
export const DndDto = z.object({
  /** 수동 방해금지 끝 시각 (없으면 null) */
  manualUntil: z.iso.datetime().nullable(),
  schedule: DndSchedule.nullable(),
  /** 지금 방해금지 중이면 끝나는 시각 (수동·스케줄 중 늦은 쪽), 아니면 null. UserDto.dndUntil과 같다 */
  activeUntil: z.iso.datetime().nullable(),
});
export type DndDto = z.infer<typeof DndDto>;

/**
 * PUT /me/dnd — 수동 방해금지. 프리셋(30분·1시간·2시간·내일까지)은 클라이언트가 사용자 시간대로 끝 시각을 계산해 보낸다.
 * 이미 지난 시각은 400. DELETE /me/dnd → 수동 방해금지 해제 (스케줄은 그대로)
 */
export const SetDndBody = z.object({ until: z.iso.datetime() });
export type SetDndBody = z.infer<typeof SetDndBody>;

/** PUT /me/dnd/schedule — 스케줄 전체 교체. null이면 끈다 */
export const SetDndScheduleBody = z.object({ schedule: DndSchedule.nullable() });
export type SetDndScheduleBody = z.infer<typeof SetDndScheduleBody>;

// ── 알림 표시 (NOTI-04) ───────────────────────────────────

/** 왜 알리는가 (알림 제목·아이콘 구분용) */
export const NotificationKind = z.enum([
  'dm',
  'mention',
  'channel_mention',
  'keyword',
  'thread_reply',
  'message',
]);
export type NotificationKind = z.infer<typeof NotificationKind>;

/**
 * 클라이언트가 띄울 알림 한 건. 연결된 클라이언트가 있으면 **한 곳에만** ephemeral `notification`으로 보내고
 * (데스크톱 > 웹, 그 대화방에 포커스가 있으면 보내지 않음), 없으면 Web Push 페이로드로 보낸다(같은 모양 + v).
 * 기록하지 않는다 — 다시 연결해도 다시 오지 않는다(DND가 끝난 뒤 밀린 알림을 보내지 않는 것과 같은 이유)
 */
export const NotificationPayload = z.object({
  wid: z.uuid(),
  channelId: z.uuid(),
  messageId: z.uuid(),
  threadRootId: z.uuid().nullable(),
  kind: NotificationKind,
  senderId: z.uuid().nullable(),
  /** 예: "김지은 · #배포". 서버가 받는 사람 기준으로 만든다 */
  title: z.string().max(200),
  /** 본문 미리보기 최대 100자. 받는 사람이 "미리보기 숨기기"를 켰으면 null */
  body: z.string().max(LIMITS.notificationPreviewMaxLength).nullable(),
  /** 소리를 낼지 (사용자 설정. DND 중에는 알림 자체가 오지 않는다) */
  sound: z.boolean(),
  /** 같은 메시지의 알림을 OS가 하나로 합치도록 쓰는 태그 */
  tag: z.string().max(100),
  createdAt: z.iso.datetime(),
});
export type NotificationPayload = z.infer<typeof NotificationPayload>;

/** 서비스 워커가 받는 Web Push 데이터 (암호화된 본문을 풀면 이 JSON) */
export const WebPushPayload = NotificationPayload.extend({ v: z.literal(1) });
export type WebPushPayload = z.infer<typeof WebPushPayload>;

// ── Web Push 구독 (NOTI-04) ───────────────────────────────

/** GET /push/vapid-public-key — 구독할 때 applicationServerKey로 쓴다 */
export const VapidKeyResponse = z.object({
  publicKey: z.string().regex(/^[A-Za-z0-9_-]{60,120}$/),
});
export type VapidKeyResponse = z.infer<typeof VapidKeyResponse>;

const B64url = (max: number) =>
  z
    .string()
    .regex(/^[A-Za-z0-9_-]+=*$/)
    .max(max);

/**
 * POST /me/push-subscriptions — 브라우저 PushSubscription.toJSON() 그대로. 지금 로그인한 세션에 묶이며,
 * 로그아웃하면 구독도 지운다. 같은 endpoint를 다시 보내면 갱신(멱등). 사용자당 20개까지(오래된 것부터 지움)
 */
export const PushSubscriptionBody = z.object({
  endpoint: z.url().max(2048).startsWith('https://'),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({ p256dh: B64url(200), auth: B64url(100) }),
});
export type PushSubscriptionBody = z.infer<typeof PushSubscriptionBody>;

export const PushSubscriptionDto = z.object({ id: z.uuid(), createdAt: z.iso.datetime() });
export type PushSubscriptionDto = z.infer<typeof PushSubscriptionDto>;

/** DELETE /me/push-subscriptions — 이 브라우저의 구독 해제 (204) */
export const DeletePushSubscriptionBody = z.object({ endpoint: z.url().max(2048) });
export type DeletePushSubscriptionBody = z.infer<typeof DeletePushSubscriptionBody>;

// ── 이메일 알림 수신 거부 (NOTI-06) ───────────────────────

/**
 * POST /email/unsubscribe — 메일 하단 링크({웹}/unsubscribe/{token})의 토큰. 로그인 없이 쓸 수 있다.
 * 토큰은 (사용자, 워크스페이스)에 묶인 서명 값이라 그 워크스페이스의 이메일 알림만 끈다
 */
export const EmailUnsubscribeBody = z.object({
  token: z.string().regex(/^[A-Za-z0-9_.-]{20,512}$/),
});
export type EmailUnsubscribeBody = z.infer<typeof EmailUnsubscribeBody>;
export const EmailUnsubscribeResponse = z.object({
  workspace: z.object({ id: z.uuid(), name: z.string() }),
  emailNotify: z.literal(false),
});
export type EmailUnsubscribeResponse = z.infer<typeof EmailUnsubscribeResponse>;
