import type { NotificationPayload } from '@weave/shared';
import { create } from 'zustand';
import { t } from '../../i18n';
import { appPath } from '../../lib/basePath';
import { notificationContent, shouldShowNotification } from '../../lib/notify';
import { viewing } from '../../lib/viewing';
import {
  isDesktop,
  showDesktopNotification,
  useDesktopPermission,
} from '../../platform/desktopBridge';

// NOTI-04 OS 알림. 서버가 사용자의 연결 중 한 곳(데스크톱 > 웹, 권한 granted)에만 ephemeral notification을 보낸다.
// 연결이 하나도 없으면 Web Push(서비스 워커, push.ts)로 온다

export type Permission = 'granted' | 'denied' | 'default';

export const clientType = (): 'web' | 'desktop' => (isDesktop() ? 'desktop' : 'web');

/** 브라우저 Notification API (데스크톱 앱은 셸이 웹 권한을 거부하므로 쓰지 않는다) */
export const notificationsSupported = () => !isDesktop() && typeof Notification !== 'undefined';

/** focus 프레임에 싣는 권한. 데스크톱은 OS 권한(셸 getInfo), 웹은 브라우저 권한 (NOTI-04) */
export function notifyPermission(): Permission {
  if (isDesktop()) return useDesktopPermission.getState().permission;
  return notificationsSupported() ? (Notification.permission as Permission) : 'denied';
}

/** 권한 상태를 화면(사이드바 배너)이 구독한다 */
export const useNotifyPermission = create<{ permission: Permission }>(() => ({
  permission: notifyPermission(),
}));

let navigateTo: ((path: string) => void) | null = null;
/** 알림을 누르면 앱 안에서 이동한다 (라우터가 등록한다) */
export function setNotificationNavigator(fn: ((path: string) => void) | null) {
  navigateTo = fn;
}

/** 알림을 눌렀을 때 그 메시지로 이동한다 (웹 알림 onclick, DESK-02 셸 알림 클릭) */
export function openNotificationTarget(
  p: Pick<NotificationPayload, 'wid' | 'channelId' | 'messageId' | 'threadRootId'>,
) {
  const path = notificationPath(p);
  if (navigateTo) navigateTo(path);
  else location.assign(appPath(path));
}

/** 알림이 가리키는 앱 안 경로 (스레드 답글이면 스레드를 연다) */
export function notificationPath(
  p: Pick<NotificationPayload, 'wid' | 'channelId' | 'messageId' | 'threadRootId'>,
) {
  return p.threadRootId
    ? `/w/${p.wid}/c/${p.channelId}?thread=${p.threadRootId}&m=${p.threadRootId}`
    : `/w/${p.wid}/c/${p.channelId}?m=${p.messageId}`;
}

export function showNotification(p: NotificationPayload) {
  const desktop = isDesktop();
  const permission = desktop
    ? notifyPermission()
    : notificationsSupported()
      ? Notification.permission
      : 'unsupported';
  if (
    !shouldShowNotification({
      permission,
      payload: p,
      focusedChannelId: viewing.channelId,
      windowFocused: typeof document !== 'undefined' && document.hasFocus(),
    })
  )
    return;
  const c = notificationContent(p, t('notify.hiddenBody'));
  // DESK-02 데스크톱: OS 알림은 셸이 띄우고, 누르면 onNotificationClick으로 돌아온다
  if (desktop) {
    showDesktopNotification({
      ...c,
      kind: p.kind,
      target: {
        wid: p.wid,
        channelId: p.channelId,
        messageId: p.messageId,
        threadRootId: p.threadRootId,
      },
    });
    return;
  }
  try {
    const n = new Notification(c.title, {
      body: c.body,
      tag: c.tag,
      silent: c.silent,
    });
    n.onclick = () => {
      window.focus();
      openNotificationTarget(p);
      n.close();
    };
  } catch {
    // 일부 브라우저(안드로이드 크롬)는 서비스 워커 알림만 허용한다 → 조용히 넘긴다
  }
}

/** 사이드바 배너의 [알림 켜기]: 사용자 동작에서만 묻는다 (첫 진입에 묻지 않는다) */
export async function requestNotifyPermission(): Promise<Permission> {
  if (!notificationsSupported()) return 'denied';
  const r = (await Notification.requestPermission()) as Permission;
  useNotifyPermission.setState({ permission: r });
  return r;
}

const BANNER_KEY = 'weave.notifyBanner.dismissed';
export const bannerDismissed = () => {
  try {
    return localStorage.getItem(BANNER_KEY) === '1';
  } catch {
    return false;
  }
};
export const dismissBanner = () => {
  try {
    localStorage.setItem(BANNER_KEY, '1');
  } catch {
    // 저장소를 쓸 수 없으면 이번 세션 동안만 숨긴다
  }
};
