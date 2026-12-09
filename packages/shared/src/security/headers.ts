// ADM-04 웹 문서(index.html·정적 파일) 보안 헤더 정책. 호스팅이 정해지지 않았으므로 정책은 여기 한 곳에 두고,
// serve-proxied(개발 VM)·운영 정적 호스팅(nginx, CloudFront 응답 헤더 정책 등)이 이 함수의 결과를 그대로 쓴다.
// API 응답 헤더는 서버(helmet)가 따로 붙인다 (04 §6.1).

export interface WebSecurityHeaderOptions {
  /** API origin (예: https://weave.sae-a.com). 같은 origin이면 생략 */
  apiOrigin?: string;
  /** WebSocket 주소 origin (예: wss://weave.sae-a.com). 같은 origin이면 생략 */
  gatewayOrigin?: string;
  /** 파일 업로드·다운로드용 스토리지 origin (Presigned URL 호스트) */
  storageOrigins?: string[];
  /** HTTPS로 서비스하는가. true면 HSTS를 붙이고 upgrade-insecure-requests를 넣는다 */
  https: boolean;
  /** 개발 서버(Vite HMR) 연결 허용. 운영에서는 false */
  dev?: boolean;
}

/** HSTS: 1년 + 하위 도메인. preload는 도메인 소유 부서와 합의한 뒤에 넣는다 */
export const HSTS_VALUE = 'max-age=31536000; includeSubDomains';

const unique = (xs: Array<string | undefined>) => [...new Set(xs.filter((x): x is string => !!x))];

/** http(s) origin에 대응하는 ws(s) origin (같은 호스트의 WebSocket) */
const wsOf = (origin: string) => origin.replace(/^http/, 'ws');

/** Content-Security-Policy 값 */
export function webContentSecurityPolicy(o: WebSecurityHeaderOptions): string {
  const storage = o.storageOrigins ?? [];
  const connect = unique([
    "'self'",
    o.apiOrigin,
    o.gatewayOrigin,
    o.apiOrigin && wsOf(o.apiOrigin),
    ...storage,
    ...(o.dev ? ['ws:', 'wss:'] : []),
  ]);
  const directives: Array<[string, string[]]> = [
    ['default-src', ["'self'"]],
    // 인라인 스크립트·eval 금지 (메시지 렌더러는 HTML 문자열을 만들지 않는다, MSG-02)
    ['script-src', ["'self'"]],
    // React style 속성·Tiptap이 인라인 style을 쓴다. 스크립트가 막혀 있어 위험이 낮다
    ['style-src', ["'self'", "'unsafe-inline'"]],
    // 아바타·워크스페이스 아이콘은 API 서명 URL, 썸네일은 스토리지 서명 URL, 붙여넣은 이미지 미리보기는 blob:
    ['img-src', unique(["'self'", 'data:', 'blob:', o.apiOrigin, ...storage])],
    ['media-src', unique(["'self'", 'blob:', ...storage])],
    ['font-src', ["'self'", 'data:']],
    ['connect-src', connect],
    // NOTI-04 서비스 워커
    ['worker-src', ["'self'"]],
    ['manifest-src', ["'self'"]],
    // PDF 미리보기(FILE-02)는 새 창으로 연다. 다른 사이트에 끼워 넣지 못하게 한다
    ['frame-src', ["'none'"]],
    ['frame-ancestors', ["'none'"]],
    ['object-src', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
  ];
  const out = directives.map(([k, v]) => `${k} ${v.join(' ')}`);
  if (o.https) out.push('upgrade-insecure-requests');
  return out.join('; ');
}

/**
 * 웹 문서에 붙일 응답 헤더 전체. 이름은 소문자.
 * - index.html: 이 헤더 + `cache-control: no-cache`
 * - 해시가 붙은 정적 파일(/assets/*): 이 헤더 + 긴 캐시
 */
export function webSecurityHeaders(o: WebSecurityHeaderOptions): Record<string, string> {
  return {
    'content-security-policy': webContentSecurityPolicy(o),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'x-frame-options': 'DENY',
    'cross-origin-opener-policy': 'same-origin',
    // 카메라·마이크·위치는 쓰지 않는다. 알림(NOTI-04)은 Permissions-Policy 대상이 아니다
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    ...(o.https ? { 'strict-transport-security': HSTS_VALUE } : {}),
  };
}
