import { describe, expect, it } from 'vitest';
import { DesktopBadgeArgs } from '@weave/shared';
import { resolveConfig } from './config.js';
import { guarded } from './ipc-guard.js';
import {
  decideNavigation,
  decideWindowOpen,
  isExternalOpenable,
  isTrustedSender,
} from './navigation.js';
import { isPermissionAllowed } from './permissions.js';

const WEB = 'https://weave.sae-a.com';
const policy = {
  webOrigin: WEB,
  authOrigins: ['https://login.microsoftonline.com'],
  storageOrigins: ['https://files.sae-a.com'],
};

describe('DESK-01 허용 origin만 창 안에서 연다', () => {
  it('웹 앱 origin과 로그인 origin은 창 안에서', () => {
    expect(decideNavigation(`${WEB}/w/1/c/2?m=3`, policy)).toBe('allow');
    expect(decideNavigation('https://login.microsoftonline.com/x/oauth2', policy)).toBe('allow');
  });
  it('외부 링크는 기본 브라우저로', () => {
    expect(decideNavigation('https://example.com/a', policy)).toBe('external');
    expect(decideNavigation('http://example.com', policy)).toBe('external');
    expect(decideNavigation('mailto:a@sae-a.com', policy)).toBe('external');
  });
  it('비슷한 origin(포트·스킴·하위 도메인)은 같은 origin이 아니다', () => {
    expect(decideNavigation('https://weave.sae-a.com.evil.test/', policy)).toBe('external');
    expect(decideNavigation('http://weave.sae-a.com/', policy)).toBe('external');
    expect(decideNavigation('https://weave.sae-a.com:8443/', policy)).toBe('external');
  });
  it('위험한 스킴은 어디에서도 열지 않는다', () => {
    for (const u of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'saeaweave://x',
      'smb://host/share',
      'not a url',
    ])
      expect(decideNavigation(u, policy)).toBe('block');
    expect(decideNavigation(`https://user:pw@weave.sae-a.com/`, policy)).toBe('block');
    expect(isExternalOpenable('https://user:pw@example.com')).toBe(false);
  });
  it('새 창: 웹 앱 주소는 지금 창에서, 로그인 origin·외부는 기본 브라우저로', () => {
    expect(decideWindowOpen(`${WEB}/w/1`, policy)).toBe('allow');
    expect(decideWindowOpen('https://login.microsoftonline.com/', policy)).toBe('external');
    expect(decideWindowOpen('https://files.sae-a.com/x.pdf', policy)).toBe('external');
    expect(decideWindowOpen('file:///C:/x', policy)).toBe('block');
  });
});

describe('DESK-01 브리지는 웹 앱 최상위 프레임에만 응답하고 인자를 검증한다', () => {
  it('보낸 프레임 확인', () => {
    expect(isTrustedSender({ url: `${WEB}/w/1`, isMainFrame: true }, WEB)).toBe(true);
    expect(isTrustedSender({ url: `${WEB}/w/1`, isMainFrame: false }, WEB)).toBe(false);
    expect(
      isTrustedSender({ url: 'https://login.microsoftonline.com/', isMainFrame: true }, WEB),
    ).toBe(false);
    expect(isTrustedSender(null, WEB)).toBe(false);
  });
  it('guarded: 믿을 수 없는 보낸 곳·잘못된 인자는 처리기를 부르지 않는다', () => {
    const calls: unknown[] = [];
    const h = guarded(
      DesktopBadgeArgs,
      (e) => isTrustedSender(e.senderFrame, WEB),
      (a) => calls.push(a),
    );
    const ok = { senderFrame: { url: `${WEB}/`, isMainFrame: true } };
    expect(() =>
      h(
        { senderFrame: { url: 'https://evil.test/', isMainFrame: true } },
        { mentionCount: 1, hasUnread: true },
      ),
    ).toThrow('UNTRUSTED_SENDER');
    expect(() => h(ok, { mentionCount: 'x' })).toThrow('INVALID_ARGS');
    expect(() => h(ok, { mentionCount: 1, hasUnread: true, extra: 1 })).not.toThrow();
    expect(calls).toEqual([{ mentionCount: 1, hasUnread: true }]);
  });
});

describe('DESK-01 권한 요청은 기본 거부', () => {
  it('웹 앱 origin의 클립보드 쓰기·전체 화면만 허용', () => {
    expect(isPermissionAllowed('clipboard-sanitized-write', `${WEB}/w`, WEB)).toBe(true);
    expect(isPermissionAllowed('fullscreen', `${WEB}/`, WEB)).toBe(true);
    for (const p of [
      'media',
      'geolocation',
      'notifications',
      'openExternal',
      'display-capture',
      'midi',
    ])
      expect(isPermissionAllowed(p, `${WEB}/`, WEB)).toBe(false);
    expect(isPermissionAllowed('clipboard-sanitized-write', 'https://evil.test/', WEB)).toBe(false);
    expect(isPermissionAllowed('fullscreen', undefined, WEB)).toBe(false);
  });
});

describe('DESK-01 설정 (WEAVE_WEB_ORIGIN)', () => {
  it('개발 실행은 환경변수가 빌드 값을 덮는다', () => {
    const c = resolveConfig({
      built: { WEAVE_WEB_ORIGIN: WEB },
      env: {
        WEAVE_WEB_ORIGIN: 'http://localhost:5180',
        WEAVE_DESKTOP_START_URL: '/code/ports/5180/',
      },
      packaged: false,
    });
    expect(c.webOrigin).toBe('http://localhost:5180');
    expect(c.startUrl).toBe('http://localhost:5180/code/ports/5180/');
  });
  it('설치된 앱은 환경변수를 무시한다', () => {
    const c = resolveConfig({
      built: { WEAVE_WEB_ORIGIN: `${WEB}/` },
      env: { WEAVE_WEB_ORIGIN: 'https://evil.test' },
      packaged: true,
    });
    expect(c.webOrigin).toBe(WEB);
    expect(c.updateFeed).toBeNull();
  });
  it('설치된 앱은 루프백 밖 http를 거부, 시작 주소는 origin 안이어야 한다', () => {
    expect(() =>
      resolveConfig({
        built: { WEAVE_WEB_ORIGIN: 'http://weave.sae-a.com' },
        env: {},
        packaged: true,
      }),
    ).toThrow();
    expect(() =>
      resolveConfig({ built: { WEAVE_WEB_ORIGIN: 'file:///x' }, env: {}, packaged: false }),
    ).toThrow();
    expect(() =>
      resolveConfig({
        built: { WEAVE_WEB_ORIGIN: WEB, WEAVE_DESKTOP_START_URL: 'https://evil.test/' },
        env: {},
        packaged: true,
      }),
    ).toThrow();
  });
  it('기본값은 로컬 개발 서버, 로그인 origin 목록은 중복·웹 origin을 뺀다', () => {
    const c = resolveConfig({
      built: {},
      env: {
        WEAVE_DESKTOP_AUTH_ORIGINS:
          'http://localhost:9080, http://localhost:9080,http://localhost:5173',
      },
      packaged: false,
    });
    expect(c.webOrigin).toBe('http://localhost:5173');
    expect(c.authOrigins).toEqual(['http://localhost:9080']);
  });
});
