// 셸 설정 (DESK-01, DESK-04). 값은 빌드할 때 넣고(scripts/build.mjs의 define),
// 개발 실행(패키징 전)일 때만 환경변수로 바꿀 수 있다. 설치된 앱은 환경변수로 다른 origin을 로드하지 않는다.
// 설치된 앱(packaged)은 https만 받는다. http 루프백은 개발 실행과 E2E에서만 허용한다

export interface ShellConfig {
  /** 로드할 웹 앱 origin (WEAVE_WEB_ORIGIN). 브리지는 이 origin에만 응답한다 */
  webOrigin: string;
  /** 처음 열 주소 (웹 앱이 하위 경로에 배포됐을 때). webOrigin 안이어야 한다 */
  startUrl: string;
  /** 로그인(SSO) 때문에 창 안에서 이동을 허용할 origin. 브리지는 응답하지 않는다 */
  authOrigins: string[];
  /** iframe으로 불러올 수 있는 파일 저장소 origin (미리보기). 브리지는 응답하지 않는다 */
  storageOrigins: string[];
  /** 자동 업데이트 피드 (generic). 없으면 업데이트 확인을 하지 않는다 */
  updateFeed: string | null;
}

export interface ConfigSource {
  built: Partial<Record<ConfigKey, string>>;
  env: Partial<Record<string, string | undefined>>;
  packaged: boolean;
}
export type ConfigKey =
  | 'WEAVE_WEB_ORIGIN'
  | 'WEAVE_DESKTOP_START_URL'
  | 'WEAVE_DESKTOP_AUTH_ORIGINS'
  | 'WEAVE_DESKTOP_STORAGE_ORIGINS'
  | 'WEAVE_DESKTOP_UPDATE_FEED';

const DEV_WEB_ORIGIN = 'http://localhost:5173';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** http(s) URL 검사. 설치된 앱은 https만, 개발 실행은 루프백 http도 허용 */
function checkUrl(raw: string, packaged: boolean, what: string): URL {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error(`${what}: URL이 아닙니다: ${raw}`);
  }
  const ok =
    u.protocol === 'https:' || (!packaged && u.protocol === 'http:' && LOOPBACK.has(u.hostname));
  if (!ok) throw new Error(`${what}: 허용하지 않는 주소입니다(설치 파일은 https만): ${raw}`);
  if (u.username || u.password) throw new Error(`${what}: 계정 정보를 넣을 수 없습니다: ${raw}`);
  return u;
}

export function normalizeOrigin(raw: string, packaged: boolean, what = 'origin'): string {
  return checkUrl(raw, packaged, what).origin;
}

export function resolveConfig({ built, env, packaged }: ConfigSource): ShellConfig {
  const pick = (k: ConfigKey): string | undefined => {
    const v = (!packaged ? env[k] : undefined) ?? built[k];
    return v && v.trim() !== '' ? v.trim() : undefined;
  };
  const list = (k: ConfigKey) =>
    (pick(k) ?? '')
      .split(',')
      .filter((s) => s.trim() !== '')
      .map((s) => normalizeOrigin(s, packaged, k));

  const rawOrigin = pick('WEAVE_WEB_ORIGIN');
  if (!rawOrigin && packaged)
    throw new Error('WEAVE_WEB_ORIGIN이 설치 파일에 들어 있지 않습니다 (scripts/package.mjs)');
  const webOrigin = normalizeOrigin(rawOrigin ?? DEV_WEB_ORIGIN, packaged, 'WEAVE_WEB_ORIGIN');
  const start = new URL(pick('WEAVE_DESKTOP_START_URL') ?? '/', webOrigin);
  if (start.origin !== webOrigin)
    throw new Error('WEAVE_DESKTOP_START_URL은 WEAVE_WEB_ORIGIN 안이어야 합니다');
  const others = (k: ConfigKey) => [...new Set(list(k).filter((o) => o !== webOrigin))];
  const feed = pick('WEAVE_DESKTOP_UPDATE_FEED');
  return {
    webOrigin,
    startUrl: start.href,
    authOrigins: others('WEAVE_DESKTOP_AUTH_ORIGINS'),
    storageOrigins: others('WEAVE_DESKTOP_STORAGE_ORIGINS'),
    updateFeed: feed ? checkUrl(feed, packaged, 'WEAVE_DESKTOP_UPDATE_FEED').href : null,
  };
}

/** 로그에 남길 주소: origin + 경로만 (쿼리·조각에 토큰이나 메시지 ID가 있을 수 있다) */
export function redactUrl(raw: string): string {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:'
      ? `${u.origin}${u.pathname}`
      : `${u.protocol}…`;
  } catch {
    return '(잘못된 URL)';
  }
}
