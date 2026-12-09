import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { BASE_PATH } from '../../lib/basePath';
import { isDesktop } from '../../platform/desktopBridge';
import { realtime } from '../../realtime/socket';
import {
  notificationsSupported,
  notifyPermission,
  setNotificationNavigator,
  useNotifyPermission,
} from './notifier';

// Web Push 코드는 권한이 있을 때만 불러온다 (초기 청크를 줄이기)
const enablePush = () => import('./push').then((m) => m.enablePush());
// 데스크톱 앱은 셸이 OS 알림을 띄운다 → Web Push를 구독하지 않는다 (NOTI-04, DESK-02)
const pushSupported = () =>
  !isDesktop() &&
  typeof window !== 'undefined' &&
  window.isSecureContext &&
  'serviceWorker' in navigator;

/** 서비스 워커가 보낸 전체 URL → 앱 안 경로 (기준 경로를 뗀다). 다른 출처면 null */
export function swTargetPath(
  url: string,
  origin = location.origin,
  base = BASE_PATH,
): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.origin !== origin || !u.pathname.startsWith(`${base}/`)) return null;
  return `${u.pathname.slice(base.length)}${u.search}`;
}

/** NOTI-04 알림 클릭 이동, 권한 변화 감지(→ focus 다시 보내기), 권한이 있으면 Web Push 구독 */
export function useNotificationsBoot() {
  const navigate = useNavigate();
  useEffect(() => {
    setNotificationNavigator((p) => void navigate(p));
    const onSw = (e: MessageEvent) => {
      const d = e.data as { type?: string; url?: string } | null;
      if (d?.type !== 'weave.navigate' || typeof d.url !== 'string') return;
      const path = swTargetPath(d.url);
      if (path) void navigate(path);
    };
    if (pushSupported()) navigator.serviceWorker.addEventListener('message', onSw);
    // 브라우저 설정에서 권한을 바꿨을 수 있다 → 창이 다시 보일 때 확인한다
    const check = () => {
      const p = notifyPermission();
      if (p !== useNotifyPermission.getState().permission) {
        useNotifyPermission.setState({ permission: p });
        realtime.resendFocus();
        if (p === 'granted' && pushSupported()) void enablePush();
      }
    };
    document.addEventListener('visibilitychange', check);
    if (notificationsSupported() && Notification.permission === 'granted') void enablePush();
    return () => {
      setNotificationNavigator(null);
      if (pushSupported()) navigator.serviceWorker.removeEventListener('message', onSw);
      document.removeEventListener('visibilitychange', check);
    };
  }, [navigate]);
}
