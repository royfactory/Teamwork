import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { guardContents, type GuardedContents } from './contents-guard.js';
import {
  PDF_VIEWER_EXTENSION_ID,
  decideFrameNavigation,
  decideGuestNavigation,
} from './navigation.js';

const WEB = 'https://weave.sae-a.com';
const STORAGE = 'https://files.sae-a.com';
const policy = {
  webOrigin: WEB,
  authOrigins: ['https://login.microsoftonline.com'],
  storageOrigins: [STORAGE],
};
const PDF_FRAME = `chrome-extension://${PDF_VIEWER_EXTENSION_ID}/index.html`;

function fakeContents(id: number) {
  const em = new EventEmitter();
  let openHandler:
    ((d: { url: string; referrer: { url: string } }) => { action: 'deny' }) | undefined;
  const c = Object.assign(em, {
    id,
    setWindowOpenHandler: (h: typeof openHandler) => {
      openHandler = h;
    },
  });
  const nav = (event: string, url: string, isMainFrame = true) => {
    const e = { url, isMainFrame, preventDefault: vi.fn() };
    em.emit(event, e);
    return e.preventDefault.mock.calls.length > 0;
  };
  return {
    c: c as unknown as GuardedContents,
    nav,
    open: (url: string, ref = '') => openHandler!({ url, referrer: { url: ref } }),
  };
}

function setup(mainId: number) {
  const deps = {
    policy,
    isMain: (id: number) => id === mainId,
    openExternal: vi.fn(),
    loadInMain: vi.fn(),
    log: vi.fn(),
  };
  return deps;
}

describe('DESK-01 메인 창이 아닌 webContents (PDF 뷰어·게스트)', () => {
  it('새 창은 언제나 거부하고 기본 브라우저로도 넘기지 않는다', () => {
    const deps = setup(1);
    const g = fakeContents(2);
    guardContents(g.c, deps);
    for (const u of ['https://example.com/', `${WEB}/w/1`, `${STORAGE}/f`])
      expect(g.open(u, `${WEB}/`)).toEqual({ action: 'deny' });
    expect(deps.openExternal).not.toHaveBeenCalled();
    expect(deps.loadInMain).not.toHaveBeenCalled();
  });
  it('이동은 웹 앱·저장소 origin만 (로그인 origin·외부·blob은 막고 외부로도 열지 않는다)', () => {
    const deps = setup(1);
    const g = fakeContents(2);
    guardContents(g.c, deps);
    expect(g.nav('will-navigate', `${WEB}/x`)).toBe(false);
    expect(g.nav('will-navigate', `${STORAGE}/f.pdf`)).toBe(false);
    for (const u of [
      'https://example.com/',
      'https://login.microsoftonline.com/',
      `blob:${WEB}/1`,
      'file:///x',
    ])
      expect(g.nav('will-navigate', u)).toBe(true);
    expect(g.nav('will-redirect', 'https://example.com/')).toBe(true);
    expect(deps.openExternal).not.toHaveBeenCalled();
    expect(decideGuestNavigation(`${STORAGE}/a`, policy)).toBe('allow');
  });
});

describe('DESK-01 메인 창은 기존 규칙 그대로', () => {
  it('외부 링크 새 창은 기본 브라우저로, 웹 앱 주소는 메인 창에서', () => {
    const deps = setup(1);
    const m = fakeContents(1);
    guardContents(m.c, deps);
    m.open('https://example.com/a', `${WEB}/`);
    m.open(`${WEB}/w/2`, `${WEB}/`);
    m.open('https://example.com/b', `${STORAGE}/`); // 저장소 iframe이 요청 → 막음
    expect(deps.openExternal.mock.calls).toEqual([['https://example.com/a']]);
    expect(deps.loadInMain.mock.calls).toEqual([[`${WEB}/w/2`]]);
  });
  it('최상위 이동: 로그인 origin 허용, 외부는 막고 기본 브라우저로', () => {
    const deps = setup(1);
    const m = fakeContents(1);
    guardContents(m.c, deps);
    expect(m.nav('will-navigate', 'https://login.microsoftonline.com/x')).toBe(false);
    expect(m.nav('will-navigate', 'https://example.com/')).toBe(true);
    expect(deps.openExternal).toHaveBeenCalledWith('https://example.com/');
  });
  it('iframe: 저장소·내장 PDF 뷰어 허용, 그 밖은 막음', () => {
    const deps = setup(1);
    const m = fakeContents(1);
    guardContents(m.c, deps);
    expect(m.nav('will-frame-navigate', `${STORAGE}/f.pdf`, false)).toBe(false);
    expect(m.nav('will-frame-navigate', `${PDF_FRAME}`, false)).toBe(false);
    expect(m.nav('will-frame-navigate', 'https://example.com/', false)).toBe(true);
    expect(m.nav('will-frame-navigate', 'chrome-extension://otherextensionid/x', false)).toBe(true);
    expect(
      decideFrameNavigation(`chrome-extension://${PDF_VIEWER_EXTENSION_ID}/0193-uuid`, policy),
    ).toBe('allow');
  });
  it('메인 창 판단은 이벤트 때 한다 (창을 다시 만들면 새 id)', () => {
    let mainId = 0; // web-contents-created 때는 아직 모른다
    const deps = { ...setup(0), isMain: (id: number) => id === mainId };
    const m = fakeContents(5);
    guardContents(m.c, deps);
    mainId = 5;
    m.open('https://example.com/', `${WEB}/`);
    expect(deps.openExternal).toHaveBeenCalledOnce();
  });
});
