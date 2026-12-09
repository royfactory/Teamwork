import type { VapidKeyResponse } from '@weave/shared';
import { api } from '../../api/client';
import { appPath } from '../../lib/basePath';
import { LANGUAGE } from '../../i18n';

// NOTI-04 Web Push. 열린 탭이 하나도 없을 때 서버가 PushProvider로 보낸다(04 §8.5 4단계).
// 서비스 워커는 기준 경로(BASE_PATH) 아래 `sw.js`, 범위도 기준 경로다 → 하위 경로 배포에서도 다른 앱과 겹치지 않는다

export const pushSupported = () =>
  typeof window !== 'undefined' &&
  window.isSecureContext &&
  'serviceWorker' in navigator &&
  'PushManager' in window;

function urlBase64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  // UX-07 서비스 워커가 쓰는 대체 문구의 언어 (언어를 바꾸면 주소가 달라져 새 워커로 바뀐다)
  return navigator.serviceWorker.register(appPath(`/sw.js?lang=${LANGUAGE}`), {
    scope: appPath('/'),
  });
}

/** 권한이 granted일 때: 구독하고 서버에 등록한다 (같은 endpoint를 다시 보내도 서버가 한 번만 둔다) */
export async function enablePush(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  try {
    const reg = await registration();
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { publicKey } = await api<VapidKeyResponse>('GET', '/push/vapid-public-key');
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    await api('POST', '/me/push-subscriptions', sub.toJSON());
    return true;
  } catch {
    return false;
  }
}

/** 로그아웃·알림 끄기: 서버 등록을 지우고 구독을 해지한다 */
export async function disablePush(): Promise<void> {
  if (!pushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration(appPath('/'));
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await api('DELETE', '/me/push-subscriptions', { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe();
  } catch {
    // 이미 해지됨
  }
}
