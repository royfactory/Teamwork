import { z } from 'zod';
import { NotificationKind } from '../schemas/notifications.js';
import { UserLocale } from '../schemas/users.js';
import { WORKSPACE_SLUG } from '../schemas/workspaces.js';
import { DESKTOP_DEEPLINK_SCHEME } from './ipc.js';

export * from './ipc.js';

// 데스크톱 셸(apps/desktop)의 preload가 `window.weaveDesktop`으로 노출하는 브리지 계약 (04 §3.2, DESK-01~06).
// - 웹(apps/web/src/platform)과 데스크톱(main·preload)이 이 파일만 같이 쓴다
// - 렌더러 → main 인자는 main이 여기 Zod 스키마로 다시 검증한다(렌더러를 믿지 않는다)
// - 범용 invoke(channel)은 없다. 아래 함수만 노출한다

/** 데스크톱 셸 수치. 값을 바꾸면 03 DESK 절도 함께 고친다 */
export const DESKTOP_LIMITS = {
  /** DESK-04 업데이트 확인 주기 (시작할 때 + 4시간마다) */ updateCheckIntervalMs: 4 * 60 * 60_000,
  /** DESK-02 뱃지에 숫자로 보여주는 최대값. 넘으면 "99+" */ badgeMaxCount: 99,
  /** DESK-01 창 최소 크기 (06 §4.2 앱 셸이 깨지지 않는 크기) */ windowMinWidth: 800,
  windowMinHeight: 560,
  /** 딥링크 URL 최대 길이 (그보다 길면 무시) */ deepLinkMaxLength: 512,
} as const;

// ── DESK-02 알림 ─────────────────────────────────────────

/** 알림을 누르면 이동할 곳 (NotificationPayload에서 그대로 옮긴다) */
export const DesktopNotificationTarget = z.object({
  wid: z.uuid(),
  channelId: z.uuid(),
  messageId: z.uuid(),
  threadRootId: z.uuid().nullable(),
});
export type DesktopNotificationTarget = z.infer<typeof DesktopNotificationTarget>;

/**
 * showNotification 인자. 웹이 NotificationPayload로 띄울지 정하고(shouldShowNotification),
 * 제목·본문(미리보기 숨기기면 i18n 문구)을 만든 뒤 넘긴다. 셸은 OS 알림만 띄운다
 */
export const DesktopShowNotificationArgs = z.object({
  tag: z.string().min(1).max(100),
  title: z.string().min(1).max(200),
  body: z.string().max(200),
  silent: z.boolean(),
  /** mention·dm이면 창에 포커스가 없을 때 작업표시줄을 깜빡이거나 독을 튀긴다 (설정으로 끔) */
  kind: NotificationKind,
  target: DesktopNotificationTarget,
});
export type DesktopShowNotificationArgs = z.infer<typeof DesktopShowNotificationArgs>;

/** 데스크톱에서는 OS가 권한을 관리한다. 지원하지 않는 OS면 denied (focus 프레임 notifyPermission에 그대로 싣는다) */
export const DesktopNotifyPermission = z.enum(['granted', 'denied']);
export type DesktopNotifyPermission = z.infer<typeof DesktopNotifyPermission>;

// ── DESK-02 뱃지 · DESK-03 트레이 ──────────────────────────

/** 모든 워크스페이스의 안 읽은 멘션 수 합계와 안 읽은 메시지 유무 (웹이 계산해서 바뀔 때마다 보낸다) */
export const DesktopBadgeArgs = z.object({
  mentionCount: z.int().min(0).max(1_000_000),
  /** 멘션이 없어도 안 읽은 메시지가 있으면 트레이 아이콘에 점을 찍는다 (06 §6) */
  hasUnread: z.boolean(),
});
export type DesktopBadgeArgs = z.infer<typeof DesktopBadgeArgs>;

/** 트레이 "방해금지" 체크 표시용. 방해금지 상태의 진실은 서버(GET /me/dnd)이고 웹이 알려 준다 */
export const DesktopDndStateArgs = z.object({ active: z.boolean() });
export type DesktopDndStateArgs = z.infer<typeof DesktopDndStateArgs>;

// ── 설정 (DESK-02·03) ────────────────────────────────────

/** 기기별 셸 설정 (userData/settings.json). 계정 설정이 아니다 */
export const DesktopSettings = z.object({
  /** DESK-03 창을 닫으면 트레이에 남는다 (기본 켬) */
  closeToTray: z.boolean(),
  /** DESK-03 로그인 시 자동 실행 (기본 켬) */
  launchAtLogin: z.boolean(),
  /** DESK-02 멘션이 오면 작업표시줄 깜빡임·독 튀기기 (기본 켬) */
  flashOnMention: z.boolean(),
});
export type DesktopSettings = z.infer<typeof DesktopSettings>;

export const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  closeToTray: true,
  launchAtLogin: true,
  flashOnMention: true,
};

export const UpdateDesktopSettingsArgs = DesktopSettings.partial()
  .strict()
  .refine((b) => Object.keys(b).length > 0, '바꿀 값이 없습니다');
export type UpdateDesktopSettingsArgs = z.infer<typeof UpdateDesktopSettingsArgs>;

// ── DESK-05 딥링크 ───────────────────────────────────────

/** 파싱한 딥링크. 웹이 slug → 워크스페이스 ID로 바꿔 /w/:wid/c/:cid?m= 로 이동한다(권한은 서버가 404로 막는다) */
export const DesktopDeepLink = z.object({
  workspaceSlug: z.string().regex(WORKSPACE_SLUG),
  channelId: z.uuid(),
  messageId: z.uuid().nullable(),
  /** 스레드 답글이면 루트 ID (`?thread=`). 없으면 null */
  threadRootId: z.uuid().nullable(),
});
export type DesktopDeepLink = z.infer<typeof DesktopDeepLink>;

/** 딥링크 URL 만들기 (웹의 "데스크톱 앱에서 열기"가 쓴다) */
export function desktopDeepLinkUrl(l: {
  workspaceSlug: string;
  channelId: string;
  messageId?: string | null;
  threadRootId?: string | null;
}): string {
  let u = `${DESKTOP_DEEPLINK_SCHEME}://workspace/${encodeURIComponent(l.workspaceSlug)}/channel/${encodeURIComponent(l.channelId)}`;
  if (l.messageId) u += `/message/${encodeURIComponent(l.messageId)}`;
  if (l.threadRootId) u += `?thread=${encodeURIComponent(l.threadRootId)}`;
  return u;
}

const DEEPLINK_BODY =
  /^workspace\/([a-z0-9-]{3,30})\/channel\/([0-9A-Fa-f-]{36})(?:\/message\/([0-9A-Fa-f-]{36}))?\/?(?:\?thread=([0-9A-Fa-f-]{36}))?$/;

/**
 * `saeaweave://workspace/{slug}/channel/{id}[/message/{id}][?thread={id}]` → DesktopDeepLink. 모양이 다르면 null.
 * main(실행 인자·open-url)과 웹이 같은 함수를 쓴다. 인코딩된 문자·다른 쿼리·조각(#)은 받지 않는다
 * (Windows는 끝에 `/`를 붙여 넘기기도 해서 끝 `/` 하나는 허용한다)
 */
export function parseDesktopDeepLink(raw: unknown): DesktopDeepLink | null {
  if (typeof raw !== 'string' || raw.length > DESKTOP_LIMITS.deepLinkMaxLength) return null;
  const prefix = `${DESKTOP_DEEPLINK_SCHEME}://`;
  if (raw.slice(0, prefix.length).toLowerCase() !== prefix) return null;
  const m = DEEPLINK_BODY.exec(raw.slice(prefix.length));
  if (!m) return null;
  const r = DesktopDeepLink.safeParse({
    workspaceSlug: m[1],
    channelId: m[2]?.toLowerCase(),
    messageId: m[3]?.toLowerCase() ?? null,
    threadRootId: m[4]?.toLowerCase() ?? null,
  });
  if (!r.success) return null;
  // 스레드 루트는 메시지를 가리킬 때만 뜻이 있다
  if (r.data.threadRootId && !r.data.messageId) return null;
  return r.data;
}

// ── 메뉴·트레이 명령 (DESK-03·06) ─────────────────────────

/** 셸 메뉴·트레이·단축키가 웹에 맡기는 동작 */
export const DesktopCommand = z.enum([
  /** `Ctrl/Cmd + F` → 상단 검색창에 포커스 (SRCH-01) */
  'focus-search',
  /** 트레이 "방해금지" → 웹이 PUT/DELETE /me/dnd 호출 (NOTI-05) */
  'toggle-dnd',
  /** 메뉴 "설정…" → 웹의 설정 화면 */
  'open-preferences',
]);
export type DesktopCommand = z.infer<typeof DesktopCommand>;

// ── UX-07 셸 메뉴 언어 ───────────────────────────────────

/** 셸 메뉴·트레이 언어. 웹 화면 언어와 같은 목록 (schemas/users.ts UserLocale) */
export const DesktopLanguage = UserLocale;
export type DesktopLanguage = z.infer<typeof DesktopLanguage>;

/**
 * setLanguage 인자. 웹이 지금 쓰는 화면 언어(브라우저 따르기면 해석한 결과 'ko' | 'en')를 시작할 때와 바뀔 때 보낸다.
 * 셸은 메뉴·트레이를 그 언어로 다시 만든다. 받기 전에는 OS 언어를 따른다
 */
export const DesktopSetLanguageArgs = z.object({ language: DesktopLanguage }).strict();
export type DesktopSetLanguageArgs = z.infer<typeof DesktopSetLanguageArgs>;

// ── DESK-04 자동 업데이트 ─────────────────────────────────

export const DesktopUpdateReady = z.object({ version: z.string().max(64) });
export type DesktopUpdateReady = z.infer<typeof DesktopUpdateReady>;

// ── 브리지 ───────────────────────────────────────────────

export const DesktopPlatform = z.enum(['darwin', 'win32', 'linux']);
export type DesktopPlatform = z.infer<typeof DesktopPlatform>;

export const DesktopInfo = z.object({
  /** 셸 버전 (package.json) */
  version: z.string(),
  platform: DesktopPlatform,
  notifyPermission: DesktopNotifyPermission,
});
export type DesktopInfo = z.infer<typeof DesktopInfo>;

/** 구독 해지 함수 */
export type DesktopUnsubscribe = () => void;

/** `window.weaveDesktop` — 있으면 데스크톱 모드다 (04 §3.2) */
export interface WeaveDesktopBridge {
  /** 셸 버전. 동기로 읽는다 */
  readonly version: string;
  readonly platform: DesktopPlatform;
  getInfo(): Promise<DesktopInfo>;
  /** OS 알림을 띄운다. 누르면 onNotificationClick 콜백이 target과 함께 불린다 (DESK-02, NOTI-04) */
  showNotification(args: DesktopShowNotificationArgs): Promise<void>;
  /** 독·작업표시줄 뱃지와 트레이 아이콘 (DESK-02·03) */
  setBadge(args: DesktopBadgeArgs): Promise<void>;
  /** 트레이 방해금지 체크 표시 (DESK-03) */
  setDndState(args: DesktopDndStateArgs): Promise<void>;
  getSettings(): Promise<DesktopSettings>;
  updateSettings(args: UpdateDesktopSettingsArgs): Promise<DesktopSettings>;
  /** 셸 메뉴·트레이 언어 (UX-07). 이 함수가 없는 이전 셸이면 웹은 부르지 않는다(OS 언어 유지) */
  setLanguage?(args: DesktopSetLanguageArgs): Promise<void>;
  /** "다시 시작하여 업데이트" 배너의 버튼 (DESK-04) */
  restartToUpdate(): Promise<void>;
  onNotificationClick(cb: (target: DesktopNotificationTarget) => void): DesktopUnsubscribe;
  /** 앱이 꺼져 있을 때 열린 딥링크도 처음 구독할 때 한 번 전달한다 (DESK-05) */
  onDeepLink(cb: (link: DesktopDeepLink) => void): DesktopUnsubscribe;
  onCommand(cb: (command: DesktopCommand) => void): DesktopUnsubscribe;
  onUpdateReady(cb: (info: DesktopUpdateReady) => void): DesktopUnsubscribe;
}
