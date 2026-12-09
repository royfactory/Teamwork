// 브리지 상수. zod 없이 읽을 수 있게 따로 둔다 — sandbox preload 번들(apps/desktop)이 `@weave/shared/desktop/ipc`로 가져온다

/** 딥링크 스킴 (DESK-05). `saeaweave://workspace/{slug}/channel/{id}[/message/{id}]` */
export const DESKTOP_DEEPLINK_SCHEME = 'saeaweave';
/** 앱 ID (macOS 번들 ID, Windows AppUserModelID) */
export const DESKTOP_APP_ID = 'com.sae-a.weave';

/** main → 렌더러 IPC 채널 이름. preload만 쓴다 (웹은 모른다) */
export const DESKTOP_IPC = {
  getInfo: 'weave:desktop:get-info',
  showNotification: 'weave:desktop:show-notification',
  setBadge: 'weave:desktop:set-badge',
  setDndState: 'weave:desktop:set-dnd-state',
  getSettings: 'weave:desktop:get-settings',
  updateSettings: 'weave:desktop:update-settings',
  setLanguage: 'weave:desktop:set-language',
  takeDeepLink: 'weave:desktop:take-deep-link',
  restartToUpdate: 'weave:desktop:restart-to-update',
  // main → 렌더러 (push)
  onNotificationClick: 'weave:desktop:notification-click',
  onDeepLink: 'weave:desktop:deep-link',
  onCommand: 'weave:desktop:command',
  onUpdateReady: 'weave:desktop:update-ready',
} as const;
