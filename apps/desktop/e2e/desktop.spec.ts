import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { startFixture } from './fixture-server.js';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WID = '0193a1b2-0000-7000-8000-0000000000a1';
const CH = '0193a1b2-0000-7000-8000-000000000001';
const MSG = '0193a1b2-0000-7000-8000-000000000002';

type Hooks = {
  notificationTags(): string[];
  clickNotification(tag: string): boolean;
  openDeepLinkUrl(url: string): void;
  externalOpened(): string[];
  badge(): { mentionCount: number; text: string; dndActive: boolean };
  language(): 'ko' | 'en' | null;
  menuLabels(): string[];
  trayTooltip(): string;
};

let web: Awaited<ReturnType<typeof startFixture>>;
let auth: Awaited<ReturnType<typeof startFixture>>;
let userData: string;

test.beforeAll(async () => {
  web = await startFixture();
  auth = await startFixture();
});
test.afterAll(async () => {
  await web.close();
  await auth.close();
});

async function launch(
  extraArgs: string[] = [],
  keepUserData = false,
): Promise<{ app: ElectronApplication; page: Page }> {
  if (!keepUserData) userData = mkdtempSync(path.join(tmpdir(), 'weave-desktop-e2e-'));
  const app = await electron.launch({
    args: [APP, ...(process.platform === 'linux' ? ['--no-sandbox'] : []), ...extraArgs],
    env: {
      ...process.env,
      WEAVE_DESKTOP_E2E: '1',
      WEAVE_DESKTOP_USER_DATA: userData,
      WEAVE_WEB_ORIGIN: web.origin,
      WEAVE_DESKTOP_AUTH_ORIGINS: auth.origin,
    },
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

const hooks = <R>(app: ElectronApplication, fn: (h: Hooks) => R) =>
  app.evaluate((_e, src) => {
    const h = (globalThis as unknown as { __weaveE2E: Hooks }).__weaveE2E;
    return new Function('h', `return (${src})(h)`)(h);
  }, fn.toString()) as Promise<R>;

test.afterEach(async () => {
  rmSync(userData, { recursive: true, force: true });
});

test('DESK-01 브리지는 필요한 함수만 노출하고 Node·ipcRenderer는 보이지 않는다', async () => {
  const { app, page } = await launch();
  const keys = await page.evaluate(() => Object.keys(window.weaveDesktop ?? {}).sort());
  expect(keys).toEqual(
    [
      'getInfo',
      'getSettings',
      'onCommand',
      'onDeepLink',
      'onNotificationClick',
      'onUpdateReady',
      'platform',
      'restartToUpdate',
      'setBadge',
      'setDndState',
      'setLanguage',
      'showNotification',
      'updateSettings',
      'version',
    ].sort(),
  );
  expect(
    await page.evaluate(() => typeof (window as unknown as { require?: unknown }).require),
  ).toBe('undefined');
  expect(
    await page.evaluate(() => typeof (window as unknown as { process?: unknown }).process),
  ).toBe('undefined');
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    // 문서화되지 않은 API지만 실제 적용된 webPreferences를 돌려준다
    return (
      w.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }
    ).getLastWebPreferences();
  });
  expect(prefs).toMatchObject({ contextIsolation: true, nodeIntegration: false, sandbox: true });
  // 잘못된 인자는 main이 거부한다
  await expect(
    page.evaluate(() => window.weaveDesktop!.setBadge({ mentionCount: -1, hasUnread: false })),
  ).rejects.toThrow(/INVALID_ARGS/);
  await page.evaluate(() => window.weaveDesktop!.setBadge({ mentionCount: 120, hasUnread: true }));
  expect(await hooks(app, (h) => h.badge())).toMatchObject({ mentionCount: 120, text: '99+' });
  await app.close();
});

test('DESK-01 외부 링크는 창 안에서 열지 않고 기본 브라우저로, 로그인 origin에는 브리지가 없다', async () => {
  const { app, page } = await launch();
  await page.click('#ext');
  await page.evaluate(() => {
    location.href = 'https://example.com/nav';
  });
  await expect
    .poll(() => hooks(app, (h) => h.externalOpened()))
    .toEqual(['https://example.com/out', 'https://example.com/nav']);
  expect(new URL(page.url()).origin).toBe(web.origin);
  await page.evaluate((u) => {
    location.href = u;
  }, `${auth.origin}/login`);
  await page.waitForURL(`${auth.origin}/login`);
  expect(await page.evaluate(() => typeof window.weaveDesktop)).toBe('undefined');
  await app.close();
});

test('DESK-02 NOTI-04 알림을 누르면 해당 메시지로 이동한다', async () => {
  const { app, page } = await launch();
  await page.evaluate(
    ([wid, ch, msg]) =>
      window.weaveDesktop!.showNotification({
        tag: `m:${msg}`,
        title: '김지은 · #배포',
        body: '배포 끝났습니다',
        silent: true,
        kind: 'mention',
        target: { wid: wid!, channelId: ch!, messageId: msg!, threadRootId: null },
      }),
    [WID, CH, MSG],
  );
  expect(await hooks(app, (h) => h.notificationTags())).toEqual([`m:${MSG}`]);
  expect(
    await app.evaluate(
      (_e, tag) =>
        (globalThis as unknown as { __weaveE2E: Hooks }).__weaveE2E.clickNotification(tag),
      `m:${MSG}`,
    ),
  ).toBe(true);
  await page.waitForURL(`${web.origin}/w/${WID}/c/${CH}?m=${MSG}`);
  await app.close();
});

test('DESK-05 앱이 꺼져 있을 때 연 딥링크로 시작하면 해당 위치로 간다, 켜진 뒤에도 받는다', async () => {
  const { app, page } = await launch([`saeaweave://workspace/sae-a/channel/${CH}/message/${MSG}`]);
  await page.waitForURL(`${web.origin}/deeplink/sae-a/${CH}?m=${MSG}`);
  await app.evaluate(
    (_e, url) => (globalThis as unknown as { __weaveE2E: Hooks }).__weaveE2E.openDeepLinkUrl(url),
    `saeaweave://workspace/dev-team/channel/${CH}`,
  );
  await page.waitForURL(`${web.origin}/deeplink/dev-team/${CH}`);
  // 모양이 틀린 링크는 무시한다
  await app.evaluate(
    (_e, url) => (globalThis as unknown as { __weaveE2E: Hooks }).__weaveE2E.openDeepLinkUrl(url),
    'saeaweave://workspace/x/channel/../../etc',
  );
  expect(
    await page.evaluate(() => (window as unknown as { __events: unknown[] }).__events.length),
  ).toBe(2);
  await app.close();
});

test('DESK-06 SRCH-01 Ctrl/Cmd+F 메뉴는 웹에 검색 포커스를 맡긴다', async () => {
  const { app, page } = await launch();
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('find')?.click());
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __events: { type: string; c?: string }[] }).__events,
      ),
    )
    .toContainEqual({ type: 'command', c: 'focus-search' });
  await app.close();
});

test('DESK-01 DESK-03 창을 닫으면 트레이에 남고, 다시 켜면 크기와 위치를 기억한다', async () => {
  const first = await launch();
  await first.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]!.setBounds({ x: 40, y: 30, width: 1000, height: 640 });
  });
  await first.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  expect(
    await first.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => w.isVisible()),
    ),
  ).toEqual([false]);
  await first.app.close();
  const second = await launch([], true);
  const b = await second.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.getBounds(),
  );
  expect({ width: b.width, height: b.height }).toEqual({ width: 1000, height: 640 });
  await second.app.close();
});

test('UX-07 웹이 고른 언어로 메뉴·트레이를 다시 그리고, 다음 실행에도 그 언어로 시작한다', async () => {
  const first = await launch();
  // 시작은 OS 언어 (xvfb 기본 로캘)
  expect(await hooks(first.app, (h) => h.language())).toBeNull();
  await expect(
    first.page.evaluate(() =>
      window.weaveDesktop!.setLanguage!({ language: 'ja' as unknown as 'en' }),
    ),
  ).rejects.toThrow(/INVALID_ARGS/);
  await first.page.evaluate(() => window.weaveDesktop!.setLanguage!({ language: 'en' }));
  expect(await hooks(first.app, (h) => h.menuLabels())).toEqual(
    process.platform === 'darwin'
      ? ['Sae-A Weave', 'Edit', 'View', 'Window', 'Help']
      : ['File', 'Edit', 'View', 'Window', 'Help'],
  );
  expect(await hooks(first.app, (h) => h.trayTooltip())).toBe('Sae-A Weave');
  await first.page.evaluate(() => window.weaveDesktop!.setLanguage!({ language: 'ko' }));
  expect((await hooks(first.app, (h) => h.menuLabels())).slice(1)).toEqual([
    '편집',
    '보기',
    '창',
    '도움말',
  ]);
  await first.page.evaluate(() => window.weaveDesktop!.setLanguage!({ language: 'en' }));
  await first.app.close();

  const second = await launch([], true);
  expect(await hooks(second.app, (h) => h.language())).toBe('en');
  expect((await hooks(second.app, (h) => h.menuLabels()))[1]).toBe('Edit');
  // 언어는 셸 내부 값이라 getSettings에는 없다
  expect(await second.page.evaluate(() => window.weaveDesktop!.getSettings())).not.toHaveProperty(
    'language',
  );
  await second.app.close();
});

test('DESK-01 PDF 미리보기 iframe은 내장 뷰어로 열리고, 외부 origin iframe은 막는다', async () => {
  const { app, page } = await launch();
  await page.goto(`${web.origin}/pdf`);
  const frames = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.webContents.mainFrame.framesInSubtree.map((f) => f.url),
    );
  // PDF iframe 안에 내장 뷰어 확장 프레임이 생기고, 그 안의 PDF 프레임도 막히지 않는다
  await expect
    .poll(async () => (await frames()).filter((u) => u.startsWith('chrome-extension://')).length)
    .toBeGreaterThan(0);
  await expect
    .poll(async () => (await frames()).filter((u) => u === `${web.origin}/a.pdf`).length)
    .toBe(2);
  expect(await frames()).not.toContain('https://example.com/');
  // 메인 창 말고 다른 webContents는 생기지 않는다 (Electron 45: PDF 뷰어는 같은 webContents의 프레임)
  expect(await app.evaluate(({ webContents }) => webContents.getAllWebContents().length)).toBe(1);
  await app.close();
});
