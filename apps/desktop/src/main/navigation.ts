// DESK-01 이동 규칙: 허용 origin 밖은 창 안에서 열지 않고, http(s)·mailto만 기본 브라우저로 넘긴다.
// origin 비교는 http(s) URL만 한다 — blob:·filesystem: 등은 origin이 웹 앱과 같아 보여도 막는다

export type NavigationDecision = 'allow' | 'external' | 'block';

export interface NavigationPolicy {
  webOrigin: string;
  authOrigins: readonly string[];
  storageOrigins: readonly string[];
}

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

const isHttp = (u: URL) => u.protocol === 'https:' || u.protocol === 'http:';

/**
 * Chromium 내장 PDF 뷰어 확장. iframe으로 PDF를 열면 그 안에 이 확장 프레임이 생긴다(Electron 45.6.1에서 확인).
 * 막으면 PDF 미리보기가 빈 화면이 된다. 비표준 스킴이라 URL.origin이 "null"이므로 스킴과 호스트로 비교한다
 */
export const PDF_VIEWER_EXTENSION_ID = 'mhjfbmdgcfjbbpaeojofohoefgiehjai';
const isPdfViewer = (u: URL) =>
  u.protocol === 'chrome-extension:' && u.host === PDF_VIEWER_EXTENSION_ID;

/** 최상위 창 이동(will-navigate, will-redirect) */
export function decideNavigation(url: string, p: NavigationPolicy): NavigationDecision {
  const u = parse(url);
  if (!u) return 'block';
  if (isHttp(u) && (u.origin === p.webOrigin || p.authOrigins.includes(u.origin))) {
    return u.username || u.password ? 'block' : 'allow';
  }
  return isExternalOpenable(u) ? 'external' : 'block';
}

/**
 * iframe 이동(will-frame-navigate). 웹 앱과 파일 저장소(미리보기) origin만 허용하고, 밖은 열지 않는다(외부 브라우저로도 넘기지 않는다).
 * about:blank·about:srcdoc은 부모 문서를 따르므로, 내장 PDF 뷰어 확장 프레임은 PDF 미리보기에 필요해서 허용한다
 */
export function decideFrameNavigation(url: string, p: NavigationPolicy): 'allow' | 'block' {
  if (url === 'about:blank' || url === 'about:srcdoc') return 'allow';
  const u = parse(url);
  if (u && isPdfViewer(u)) return 'allow';
  if (!u || !isHttp(u) || u.username || u.password) return 'block';
  return u.origin === p.webOrigin || p.storageOrigins.includes(u.origin) ? 'allow' : 'block';
}

/** 메인 창이 아닌 webContents(PDF 뷰어·게스트 등)의 이동: 웹 앱·저장소 origin만, 밖은 열지 않는다 */
export function decideGuestNavigation(url: string, p: NavigationPolicy): 'allow' | 'block' {
  const u = parse(url);
  if (!u || !isHttp(u) || u.username || u.password) return 'block';
  return u.origin === p.webOrigin || p.storageOrigins.includes(u.origin) ? 'allow' : 'block';
}

/**
 * 새 창 요청(target=_blank, window.open). 셸은 새 창을 만들지 않는다.
 * 웹 앱 안 주소면 지금 창에서 열고('allow'), 밖이면 기본 브라우저로 연다.
 *
 * 외부 브라우저로 넘기는 것은 최상위 프레임(웹 앱)이 요청했을 때만이다. Electron의 window open 처리기는
 * 요청한 프레임을 알려 주지 않으므로(45.6.1에서 확인) referrer로 판단한다: referrer가 있고 웹 앱 origin이 아니면
 * iframe(파일 미리보기 등)이 요청한 것이라 막는다. referrer가 없는 요청(rel=noreferrer 링크)은 구분할 수 없어
 * 웹 앱 요청으로 본다 — 그래서 iframe은 will-frame-navigate로 웹 앱·저장소 origin만 허용한다
 */
export function decideWindowOpen(
  url: string,
  p: NavigationPolicy,
  referrerUrl = '',
): NavigationDecision {
  const u = parse(url);
  if (!u) return 'block';
  if (referrerUrl !== '') {
    const r = parse(referrerUrl);
    if (!r || !isHttp(r) || r.origin !== p.webOrigin) return 'block';
  }
  if (isHttp(u) && u.origin === p.webOrigin) return u.username || u.password ? 'block' : 'allow';
  return isExternalOpenable(u) ? 'external' : 'block';
}

/** 기본 브라우저(shell.openExternal)로 넘겨도 되는 주소. file:, javascript:, 사내 앱 스킴 등은 넘기지 않는다 */
export function isExternalOpenable(u: URL | string): boolean {
  const url = typeof u === 'string' ? parse(u) : u;
  if (!url) return false;
  if (url.protocol === 'mailto:') return true;
  return isHttp(url) && !url.username && !url.password;
}

/** IPC를 보낸 프레임이 웹 앱(최상위 프레임, 허용 origin)인지. 로그인 페이지·iframe에는 브리지가 응답하지 않는다 */
export function isTrustedSender(
  frame: { url: string; isMainFrame: boolean } | null | undefined,
  webOrigin: string,
): boolean {
  if (!frame || !frame.isMainFrame) return false;
  const u = parse(frame.url);
  return !!u && isHttp(u) && u.origin === webOrigin;
}
