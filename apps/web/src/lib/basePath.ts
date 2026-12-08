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
