// 앱이 하위 경로(예: 워크숍 프록시 `/code/ports/5180/`)에서 서빙될 때를 위한 기준 경로.
// 빌드 시 `WEAVE_PUBLIC_BASE_PATH`로 정하고(vite `base`), 기본은 `/`.
// API·WebSocket·라우터·복사하는 링크가 모두 이 값을 앞에 붙인다.

/** 끝 슬래시 없는 기준 경로. 루트면 빈 문자열 */
export const BASE_PATH = import.meta.env.BASE_URL.replace(/\/$/, '');

/** 앱 안 경로(`/w/…`) → 실제 주소 경로 */
export const appPath = (path: string) => `${BASE_PATH}${path}`;

/** 앱 안 경로 → 공유용 전체 URL */
export const appUrl = (path: string, origin = location.origin) => `${origin}${appPath(path)}`;

export const apiPath = (path: string) => `${BASE_PATH}/api/v1${path}`;

export const wsUrl = (query: string) =>
  `${location.origin.replace(/^http/, 'ws')}${BASE_PATH}/ws?${query}`;

// 하위 경로로 실행할 때(BASE_PATH 있음)만: 서버가 준 절대 URL 중 스토리지(Presigned 업로드·다운로드)와
// API(아바타 서명 URL) 원점을 이 앱의 프록시 경로로 바꾼다. 원점은 빌드할 때 정한다(build:proxied에서만 바꿔 쓴다).
// 루트(5173)에서는 아무것도 바꾸지 않는다.
const trim = (s: string) => s.replace(/\/$/, '');
const S3_ORIGIN = trim(import.meta.env.WEAVE_PUBLIC_S3_ORIGIN ?? 'http://localhost:8333');
const API_ORIGIN = trim(import.meta.env.WEAVE_PUBLIC_API_ORIGIN ?? 'http://localhost:4000/api/v1');

export function viaBasePath(url: string, base = BASE_PATH): string {
  if (!base) return url;
  if (url.startsWith(`${S3_ORIGIN}/`)) return `${base}/s3${url.slice(S3_ORIGIN.length)}`;
  if (url.startsWith(`${API_ORIGIN}/`)) return `${base}/api/v1${url.slice(API_ORIGIN.length)}`;
  return url;
}
