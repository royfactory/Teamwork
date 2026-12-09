// 권한 요청은 기본 거부한다 (DESK-01 보안). 웹 앱 origin에서 꼭 필요한 것만 허용한다.
// 알림은 브리지(showNotification)로 띄우므로 Notification 권한도 주지 않는다

const ALLOWED_FOR_WEB = new Set([
  // 메시지 링크 복사 (navigator.clipboard.writeText)
  'clipboard-sanitized-write',
  // 이미지·동영상 미리보기 전체 화면
  'fullscreen',
]);

export function isPermissionAllowed(
  permission: string,
  requestingUrl: string | undefined,
  webOrigin: string,
): boolean {
  if (!ALLOWED_FOR_WEB.has(permission) || !requestingUrl) return false;
  try {
    return new URL(requestingUrl).origin === webOrigin;
  } catch {
    return false;
  }
}
