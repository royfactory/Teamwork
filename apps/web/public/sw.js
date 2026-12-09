/* 세아위브 서비스 워커 — NOTI-04 Web Push (열린 탭이 없을 때만 서버가 보낸다, 04 §8.5).
 * 등록 범위(registration.scope)가 앱의 기준 경로다. 하위 경로 배포(예 /code/ports/5180/)에서도 주소를 직접 쓰지 않는다.
 * 캐시·오프라인 처리는 하지 않는다 (fetch 핸들러 없음) */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const UUID = /^[0-9a-f-]{36}$/i;

function pathOf(p) {
  if (!UUID.test(p.wid) || !UUID.test(p.channelId) || !UUID.test(p.messageId)) return '';
  if (p.threadRootId && UUID.test(p.threadRootId))
    return `w/${p.wid}/c/${p.channelId}?thread=${p.threadRootId}&m=${p.threadRootId}`;
  return `w/${p.wid}/c/${p.channelId}?m=${p.messageId}`;
}

self.addEventListener('push', (event) => {
  let p;
  try {
    p = event.data ? event.data.json() : null;
  } catch {
    p = null;
  }
  if (!p || p.v !== 1 || typeof p.title !== 'string') return;
  event.waitUntil(
    self.registration.showNotification(p.title.slice(0, 200), {
      // 미리보기 숨기기면 body가 null → 일반 문구
      body: typeof p.body === 'string' ? p.body.slice(0, 100) : '새 메시지가 있습니다',
      tag: typeof p.tag === 'string' ? p.tag : undefined,
      silent: !p.sound,
      data: { path: pathOf(p) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const scope = self.registration.scope; // 끝이 '/'
  const target = new URL((event.notification.data && event.notification.data.path) || '', scope)
    .href;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const mine = wins.find((c) => c.url.startsWith(scope));
      if (mine) {
        await mine.focus();
        // 앱이 라우터로 옮긴다 (전체 새로고침 없이)
        mine.postMessage({ type: 'weave.navigate', url: target });
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
