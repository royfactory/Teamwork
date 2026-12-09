/* eslint-disable @typescript-eslint/no-explicit-any -- REST 응답 본문은 테스트에서 느슨하게 읽는다 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  _electron as electron,
  chromium,
  expect,
  request,
  test,
  type APIRequestContext,
  type Browser,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

// 데스크톱 셸 ↔ 실제 웹 앱 연동 E2E (DESK-02·03·05·06, NOTI-04, SRCH-01 데스크톱 단축키).
// 가짜 웹(fixture-server) 대신 개발 웹(:5173)을 셸에 로드하고, 다른 사용자는 REST로 움직인다.
// 개발 서버가 떠 있어야 한다: pnpm db:seed --reset && pnpm dev
// 실행: WEAVE_DESKTOP_REAL_WEB=1 xvfb-run -a pnpm --filter @weave/desktop test:electron real-web
// OS 알림은 main 프로세스의 E2E 대역(__weaveE2E)이 기록하고, 클릭도 그것으로 흉내 낸다(헤드리스에는 알림 센터가 없다)

test.skip(
  !process.env.WEAVE_DESKTOP_REAL_WEB,
  'WEAVE_DESKTOP_REAL_WEB=1 이고 pnpm dev가 떠 있을 때만',
);
test.describe.configure({ timeout: 90_000 });

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = process.env.WEAVE_WEB_ORIGIN ?? 'http://localhost:5173';
const PASSWORD = 'weave-dev-1234';
const REDIS = process.env.WEAVE_E2E_REDIS_CONTAINER ?? 'sae-a-weave-redis-1';

type Hooks = {
  notificationTags(): string[];
  clickNotification(tag: string): boolean;
  openDeepLinkUrl(url: string): void;
  command(c: string): void;
  settings(): { closeToTray: boolean; launchAtLogin: boolean; flashOnMention: boolean };
  badge(): { mentionCount: number; hasUnread: boolean; text: string; dndActive: boolean };
};

const redis = (...args: string[]) =>
  execFileSync('docker', ['exec', REDIS, 'redis-cli', ...args], { encoding: 'utf8' });
function clearRateLimits(pattern = 'rl:*') {
  const keys = redis('--scan', '--pattern', pattern).split('\n').filter(Boolean);
  if (keys.length) redis('DEL', ...keys);
}
/** 이 사용자의 살아 있는 연결(presence:conn) 항목 */
const connEntries = (uid: string) => {
  const out = redis('HGETALL', `presence:conn:${uid}`).split('\n').filter(Boolean);
  const entries: Array<{ clientType: string; notifyPermission?: string; closedAt?: number }> = [];
  for (let i = 1; i < out.length; i += 2) entries.push(JSON.parse(out[i]!));
  // 끊긴 연결은 30초 유예 동안 closedAt을 달고 남는다 (PRES-01). 알림 대상은 살아 있는 연결만
  return entries.filter((e) => e.closedAt === undefined);
};

interface Api {
  userId: string;
  ctx: APIRequestContext;
  wid: string;
  call<T = any>(method: string, p: string, body?: unknown): Promise<{ status: number; body: T }>;
}
async function apiLogin(handle: string): Promise<Api> {
  const ctx = await request.newContext({ baseURL: WEB });
  const r = await ctx.post('/api/v1/auth/login', {
    data: { email: `${handle}@sae-a.test`, password: PASSWORD },
  });
  if (!r.ok()) throw new Error(`login ${handle}: ${r.status()} ${await r.text()}`);
  const login = await r.json();
  const call = async <T = any>(method: string, p: string, body?: unknown) => {
    const res = await ctx.fetch(`/api/v1${p}`, {
      method,
      headers: { authorization: `Bearer ${login.accessToken}` },
      ...(body !== undefined ? { data: body } : {}),
    });
    const text = await res.text();
    return { status: res.status(), body: (text ? JSON.parse(text) : undefined) as T };
  };
  const wss = (await call<Array<{ id: string; slug: string }>>('GET', '/workspaces')).body;
  return { userId: login.user.id, ctx, wid: wss.find((w) => w.slug === 'sae-a')!.id, call };
}
const mentionDoc = (userId: string, text: string) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'mention', attrs: { kind: 'user', userId } },
        { type: 'text', text: ` ${text}` },
      ],
    },
  ],
});
async function send(api: Api, cid: string, contentJson: unknown) {
  clearRateLimits(`rl:msg:${api.userId}`);
  const r = await api.call('POST', `/workspaces/${api.wid}/channels/${cid}/messages`, {
    clientMsgId: randomUUID(),
    contentJson,
  });
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  return r.body as { id: string; seq: number };
}
let n = 0;
const uniq = (p: string) => `${p}-${Date.now().toString(36)}${(n++).toString(36)}`;

let alice: Api;
let bob: Api;
let userData: string;
let app: ElectronApplication | null = null;

test.beforeAll(async () => {
  clearRateLimits();
  alice = await apiLogin('alice');
  bob = await apiLogin('bob');
});
test.afterAll(async () => {
  await alice?.ctx.dispose();
  await bob?.ctx.dispose();
});
test.beforeEach(async () => {
  clearRateLimits();
  userData = mkdtempSync(path.join(tmpdir(), 'weave-desktop-real-'));
  // 이전 테스트의 안 읽음·방해금지가 뱃지·알림에 섞이지 않게
  for (const w of (await alice.call<Array<{ id: string }>>('GET', '/workspaces')).body)
    await alice.call('POST', `/workspaces/${w.id}/read-all`);
  await alice.call('DELETE', '/me/dnd');
});
test.afterEach(async () => {
  await app?.close().catch(() => {});
  app = null;
  rmSync(userData, { recursive: true, force: true });
});

async function launch(extraArgs: string[] = []): Promise<Page> {
  app = await electron.launch({
    args: [APP, ...(process.platform === 'linux' ? ['--no-sandbox'] : []), ...extraArgs],
    env: {
      ...process.env,
      WEAVE_DESKTOP_E2E: '1',
      WEAVE_DESKTOP_USER_DATA: userData,
      WEAVE_WEB_ORIGIN: WEB,
      // 로그인 화면은 브라우저 시간대를 보낸다(AUTH-06). VM 기본 UTC로 로그인하면 alice 시간대가 바뀌어
      // 다른 spec(MSG-05 툴팁 시각 등)이 깨진다 → 웹 E2E(playwright.config timezoneId)와 같은 시간대로
      TZ: 'Asia/Seoul',
    },
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return page;
}
const hooks = <R>(fn: (h: Hooks, a: any) => R, arg?: unknown) =>
  app!.evaluate(
    (_e, [src, a]) => {
      const h = (globalThis as unknown as { __weaveE2E: Hooks }).__weaveE2E;
      return new Function('h', 'a', `return (${src as string})(h, a)`)(h, a);
    },
    [fn.toString(), arg] as const,
  ) as Promise<R>;

/** 셸 안에서 로그인 화면으로 로그인하고 #general까지 기다린다 */
async function uiLogin(page: Page, handle = 'alice') {
  await page.getByLabel('이메일').fill(`${handle}@sae-a.test`);
  await page.getByLabel('비밀번호').fill(PASSWORD);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'general' })).toBeVisible({
    timeout: 20_000,
  });
}
/** 셸 연결이 서버에 데스크톱 + OS 알림 허용으로 등록될 때까지 (NOTI-04 focus 프레임) */
const waitDesktopConn = () =>
  expect
    .poll(() =>
      connEntries(alice.userId).some(
        (e) => e.clientType === 'desktop' && e.notifyPermission === 'granted',
      ),
    )
    .toBe(true);
async function channelWithAlice(name = uniq('desk-qa')) {
  const r = await bob.call('POST', `/workspaces/${bob.wid}/channels`, {
    name,
    type: 'public',
    memberIds: [alice.userId],
  });
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  return r.body as { id: string; name: string };
}
const searchBox = (p: Page) => p.getByRole('combobox', { name: '검색' });
const composer = (p: Page) => p.getByRole('textbox', { name: '메시지 입력' });

test('DESK-02 NOTI-04 실제 웹: 로그인 → 다른 사람의 멘션 → OS 알림 → 누르면 그 메시지로 이동, 뱃지가 오르내린다', async () => {
  const page = await launch();
  await uiLogin(page);
  // AUTH-05 데스크톱 셸에서 로그인한 세션은 clientType=desktop
  const sessions = (await alice.call<any>('GET', '/me/sessions')).body;
  const list: Array<{ clientType: string; current?: boolean }> = Array.isArray(sessions)
    ? sessions
    : sessions.sessions;
  expect(list.some((s) => s.clientType === 'desktop')).toBe(true);
  await waitDesktopConn();
  await expect.poll(() => hooks((h) => h.badge().mentionCount)).toBe(0);

  const ch = await channelWithAlice();
  const text = uniq('배포 확인 부탁');
  const msg = await send(bob, ch.id, mentionDoc(alice.userId, text));

  // OS 알림 (main 대역이 tag로 기록)
  await expect.poll(() => hooks((h) => h.notificationTags())).toContain(`m:${msg.id}`);
  // DESK-02 안 읽은 멘션 수 뱃지 (setBadge)
  await expect
    .poll(() => hooks((h) => h.badge()))
    .toMatchObject({ mentionCount: 1, hasUnread: true, text: '1' });

  expect(await hooks((h, tag) => h.clickNotification(tag as string), `m:${msg.id}`)).toBe(true);
  await expect(page.getByRole('heading', { level: 2, name: ch.name })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/w/${alice.wid}/c/${ch.id}`));
  await expect(page.getByTestId('message-list').getByText(text)).toBeVisible();
  // 그 대화방을 열어 읽었으므로 뱃지가 0으로 내려간다
  await expect.poll(() => hooks((h) => h.badge())).toMatchObject({ mentionCount: 0, text: '' });
});

test('NOTI-04 DESK-02 같은 사용자가 데스크톱과 웹에 동시에 있으면 데스크톱에만 알림, 데스크톱을 닫으면 웹으로', async () => {
  const page = await launch();
  await uiLogin(page);
  await waitDesktopConn();

  // 같은 계정의 웹 창 (브라우저 Notification을 기록용으로 바꾸고 granted로 흉내 낸다)
  const browser: Browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ baseURL: WEB, locale: 'ko-KR' });
    await ctx.addInitScript(() => {
      const w = window as unknown as { __notes: string[] };
      w.__notes = [];
      class Rec {
        constructor(title: string, o?: NotificationOptions) {
          w.__notes.push(`${title}|${o?.tag ?? ''}`);
        }
        close() {}
        static permission = 'granted';
        static requestPermission = () => Promise.resolve('granted');
      }
      (window as unknown as { Notification: unknown }).Notification = Rec;
    });
    const web = await ctx.newPage();
    await web.goto('/');
    await uiLogin(web);
    await expect
      .poll(() =>
        connEntries(alice.userId).some(
          (e) => e.clientType === 'web' && e.notifyPermission === 'granted',
        ),
      )
      .toBe(true);
    const webNotes = () => web.evaluate(() => (window as unknown as { __notes: string[] }).__notes);

    const ch = await channelWithAlice();
    const m1 = await send(bob, ch.id, mentionDoc(alice.userId, uniq('데스크톱 우선')));
    await expect.poll(() => hooks((h) => h.notificationTags())).toContain(`m:${m1.id}`);
    // 서버는 한 연결에만 보낸다 → 데스크톱이 받았으면 웹에는 오지 않는다
    expect(await webNotes()).toEqual([]);

    // 데스크톱을 닫으면(연결 끊김) 다음 알림은 웹이 받는다
    await app!.close();
    app = null;
    await expect
      .poll(() => connEntries(alice.userId).some((e) => e.clientType === 'desktop'))
      .toBe(false);
    const m2 = await send(bob, ch.id, mentionDoc(alice.userId, uniq('웹으로')));
    await expect.poll(webNotes).toContainEqual(expect.stringContaining(`|m:${m2.id}`));
    expect((await webNotes()).some((s) => s.endsWith(`|m:${m1.id}`))).toBe(false);
  } finally {
    await browser.close();
  }
});

test('DESK-03 NOTI-05 트레이 방해금지 토글: 꺼져 있으면 1시간 켜고 체크 표시, 다시 누르면 끈다', async () => {
  const page = await launch();
  await uiLogin(page);
  await expect.poll(() => hooks((h) => h.badge().dndActive)).toBe(false);

  // 트레이 메뉴 항목의 click은 command('toggle-dnd')를 부른다 (menu.ts, shell.test.ts에서 확인)
  const before = Date.now();
  await hooks((h) => h.command('toggle-dnd'));
  await expect
    .poll(async () => (await alice.call('GET', '/me/dnd')).body.manualUntil)
    .not.toBeNull();
  const until = Date.parse((await alice.call('GET', '/me/dnd')).body.manualUntil);
  // 1시간 (분 단위 반올림 여유 ±2분)
  expect(until - before).toBeGreaterThan(58 * 60_000);
  expect(until - before).toBeLessThan(62 * 60_000);
  // 웹이 서버 결과로 setDndState → 트레이 체크 표시
  await expect.poll(() => hooks((h) => h.badge().dndActive)).toBe(true);

  await hooks((h) => h.command('toggle-dnd'));
  await expect.poll(async () => (await alice.call('GET', '/me/dnd')).body.manualUntil).toBeNull();
  await expect.poll(() => hooks((h) => h.badge().dndActive)).toBe(false);
});

test('DESK-06 메뉴 "설정…"(환경설정)은 설정 대화상자의 데스크톱 앱 탭을 열고, 바꾼 값은 셸에 저장된다', async () => {
  const page = await launch();
  await uiLogin(page);
  await app!.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()?.getMenuItemById('preferences')?.click(),
  );
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('tab', { name: '데스크톱 앱', selected: true })).toBeVisible();
  const flash = dialog.getByRole('switch', { name: /멘션이 오면 작업표시줄/ });
  await expect(flash).toBeChecked();
  await expect(dialog.getByRole('switch', { name: '창을 닫으면 트레이에 남기기' })).toBeChecked();
  await expect(dialog.getByRole('switch', { name: '로그인할 때 자동 실행' })).toBeChecked();
  await flash.click();
  await expect(flash).not.toBeChecked();
  await expect.poll(() => hooks((h) => h.settings().flashOnMention)).toBe(false);
});

test('DESK-06 SRCH-01 데스크톱 Ctrl/Cmd+F(키 입력과 메뉴 명령 모두)는 실제 웹의 검색창에 포커스를 준다', async () => {
  const page = await launch();
  await uiLogin(page);
  await expect(composer(page)).toBeFocused();

  // 1) 메뉴 "찾기" → focus-search 명령
  await app!.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('find')?.click());
  await expect(searchBox(page)).toBeFocused();

  // 2) OS 키 입력 경로 (메뉴 가속기 / 웹 keydown): 작성기로 돌아간 뒤 Ctrl+F (macOS는 Cmd)
  await composer(page).click();
  await expect(composer(page)).toBeFocused();
  await app!.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0]!.webContents;
    const mod = process.platform === 'darwin' ? 'meta' : 'control';
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'F', modifiers: [mod] });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'F', modifiers: [mod] });
  });
  await expect(searchBox(page)).toBeFocused();
  // 검색어 + Enter → 결과 화면
  await page.keyboard.type('general');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=general/);
});

test('DESK-05 saeaweave:// 딥링크: 실행 중이면 그 대화방·메시지로, 모르는 slug면 안내를 띄운다', async () => {
  const page = await launch();
  await uiLogin(page);
  const ch = await channelWithAlice();
  const text = uniq('딥링크 대상');
  const msg = await send(bob, ch.id, {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });

  await hooks(
    (h, u) => h.openDeepLinkUrl(u as string),
    `saeaweave://workspace/sae-a/channel/${ch.id}`,
  );
  await expect(page.getByRole('heading', { level: 2, name: ch.name })).toBeVisible();

  await hooks(
    (h, u) => h.openDeepLinkUrl(u as string),
    'saeaweave://workspace/sae-a/channel/' + ch.id + '/message/' + msg.id,
  );
  await expect(page).toHaveURL(new RegExp(`/w/${alice.wid}/c/${ch.id}`));
  await expect(page.getByTestId('message-list').getByText(text)).toBeVisible();

  // 내가 속하지 않은(없는) 워크스페이스 slug → 이동하지 않고 안내
  // 처리한 뒤 주소에서 ?m= 를 지운다 → 경로만 비교
  const url = new URL(page.url()).pathname;
  await hooks(
    (h, u) => h.openDeepLinkUrl(u as string),
    `saeaweave://workspace/no-such-ws/channel/${ch.id}`,
  );
  await expect(
    page.getByText('링크를 열 수 없습니다. 참여한 워크스페이스인지 확인해 주세요.'),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(url);
  await expect(page.getByRole('heading', { level: 2, name: ch.name })).toBeVisible();
});

test('DESK-05 앱이 꺼져 있을 때 딥링크로 실행하면(로그인 유지) 로그인 뒤 그 메시지로 이동한다', async () => {
  let page = await launch();
  await uiLogin(page);
  const ch = await channelWithAlice();
  const text = uniq('콜드 스타트');
  const msg = await send(bob, ch.id, {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });
  await app!.close();
  app = null;

  page = await launch([`saeaweave://workspace/sae-a/channel/${ch.id}/message/${msg.id}`]);
  await expect(page.getByRole('heading', { level: 2, name: ch.name })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByTestId('message-list').getByText(text)).toBeVisible();
});

test('DESK-06 실제 웹: Ctrl/Cmd + = / - / 0 확대·축소, Ctrl/Cmd + [ ] 뒤로·앞으로 (OS 키 입력 경로)', async () => {
  const page = await launch();
  await uiLogin(page);
  const ch = await channelWithAlice();
  const press = (keyCode: string) =>
    app!.evaluate(({ BrowserWindow }, k) => {
      const wc = BrowserWindow.getAllWindows()[0]!.webContents;
      const mod = process.platform === 'darwin' ? 'meta' : 'control';
      wc.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers: [mod] });
      wc.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers: [mod] });
    }, keyCode);
  const zoom = () =>
    app!.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.webContents.getZoomLevel(),
    );
  await page.getByRole('heading', { level: 2, name: 'general' }).click();
  await press('=');
  await expect.poll(zoom).toBeGreaterThan(0);
  await press('0');
  await expect.poll(zoom).toBe(0);
  await press('-');
  await expect.poll(zoom).toBeLessThan(0);
  await press('0');
  await expect.poll(zoom).toBe(0);

  // general → 새 채널로 이동한 뒤 뒤로·앞으로
  await page
    .getByRole('complementary', { name: '대화방 목록' })
    .getByRole('link', { name: ch.name, exact: true })
    .click();
  await expect(page.getByRole('heading', { level: 2, name: ch.name })).toBeVisible();
  await page.getByRole('heading', { level: 2, name: ch.name }).click();
  await press('[');
  await expect(page.getByRole('heading', { level: 2, name: 'general' })).toBeVisible();
  await press(']');
  await expect(page.getByRole('heading', { level: 2, name: ch.name })).toBeVisible();
});

test('DESK-02 창에 포커스가 없을 때 멘션이 오면 작업표시줄을 깜빡이고, 설정에서 끄면 깜빡이지 않는다', async () => {
  const page = await launch();
  await uiLogin(page);
  await waitDesktopConn();
  // main 프로세스의 창 인스턴스에 대역: 포커스 없음으로 보이게 하고 flashFrame 호출을 기록한다
  // (macOS 독 튀기기 app.dock.bounce는 Linux에서 확인할 수 없다)
  await app!.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]! as unknown as Record<string, unknown>;
    const calls: boolean[] = [];
    (globalThis as Record<string, unknown>).__flash = calls;
    w.isFocused = () => false;
    w.flashFrame = (f: boolean) => void calls.push(f);
  });
  const flashes = () =>
    app!.evaluate(() => (globalThis as unknown as { __flash: boolean[] }).__flash.slice());
  const ch = await channelWithAlice();
  const m1 = await send(bob, ch.id, mentionDoc(alice.userId, uniq('깜빡임')));
  await expect.poll(() => hooks((h) => h.notificationTags())).toContain(`m:${m1.id}`);
  expect(await flashes()).toContain(true);

  await page.evaluate(() => window.weaveDesktop!.updateSettings({ flashOnMention: false }));
  await app!.evaluate(() => {
    (globalThis as unknown as { __flash: boolean[] }).__flash.length = 0;
  });
  const m2 = await send(bob, ch.id, mentionDoc(alice.userId, uniq('깜빡임 끔')));
  await expect.poll(() => hooks((h) => h.notificationTags())).toContain(`m:${m2.id}`);
  expect(await flashes()).not.toContain(true);
});

test('DESK-04 업데이트를 내려받았다는 신호가 오면 실제 웹에 "다시 시작하여 업데이트" 배너가 뜬다', async () => {
  const page = await launch();
  await uiLogin(page);
  // 실제 다운로드(electron-updater)는 패키징된 앱에서만 돈다 → main에서 같은 IPC 신호를 보낸다
  await app!.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.webContents.send('weave:desktop:update-ready', {
      version: '9.9.9',
    }),
  );
  await expect(
    page.getByText('새 버전(9.9.9)을 내려받았습니다. 다시 시작하면 적용됩니다.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: '다시 시작하여 업데이트' })).toBeVisible();
});

test('UX-07 실제 웹 설정에서 English를 고르면 셸 메뉴·트레이가 영어로 바뀌고(setLanguage), 한국어로 되돌리면 셸도 한국어로 돌아온다', async () => {
  // alice는 다른 spec이 한국어 이름으로 찾으므로 따로 쓰는 계정 (끝나면 ko로 되돌린다)
  const user = await apiLogin('yuna');
  type LangHooks = { language(): string | null; menuLabels(): string[]; trayTooltip(): string };
  // hooks()는 함수를 문자열로 넘기므로(클로저 불가) 매번 직접 쓴다
  try {
    await user.call('PATCH', '/me', { locale: 'ko' });
    const page = await launch();
    await uiLogin(page, 'yuna');
    const koMenu = await hooks((h) => (h as unknown as LangHooks).menuLabels());
    const koTray = await hooks((h) => (h as unknown as LangHooks).trayTooltip());
    expect(koMenu.slice(1)).toEqual(['편집', '보기', '창', '도움말']);

    // 실제 웹 설정 화면에서 언어를 English로
    await page.getByRole('button', { name: '설정' }).click();
    const dialog = page.getByRole('dialog', { name: '설정' });
    await dialog.getByRole('tab', { name: '일반' }).click();
    await dialog.getByRole('combobox', { name: '언어' }).selectOption('en');
    await dialog.getByRole('button', { name: '저장' }).click();
    await expect(page.getByRole('textbox', { name: 'Message input' })).toBeVisible({
      timeout: 20_000,
    });
    // 웹 → 셸 setLanguage → 메뉴·트레이 다시 그림
    await expect.poll(() => hooks((h) => (h as unknown as LangHooks).language())).toBe('en');
    await expect
      .poll(() => hooks((h) => (h as unknown as LangHooks).menuLabels()))
      .toEqual(
        process.platform === 'darwin'
          ? ['Sae-A Weave', 'Edit', 'View', 'Window', 'Help']
          : ['File', 'Edit', 'View', 'Window', 'Help'],
      );
    await expect
      .poll(() => hooks((h) => (h as unknown as LangHooks).trayTooltip()))
      .toBe('Sae-A Weave');

    // 한국어로 되돌리기 (같은 설정 화면, 영어 이름)
    await page.getByRole('button', { name: 'Settings' }).click();
    const d2 = page.getByRole('dialog', { name: 'Settings' });
    await d2.getByRole('tab', { name: 'General' }).click();
    await d2.getByRole('combobox', { name: 'Language' }).selectOption('ko');
    await d2.getByRole('button', { name: 'Save' }).click();
    await expect(composer(page)).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => hooks((h) => (h as unknown as LangHooks).language())).toBe('ko');
    await expect.poll(() => hooks((h) => (h as unknown as LangHooks).menuLabels())).toEqual(koMenu);
    await expect.poll(() => hooks((h) => (h as unknown as LangHooks).trayTooltip())).toBe(koTray);
    expect((await user.call('GET', '/me')).body.locale).toBe('ko');
  } finally {
    await user.call('PATCH', '/me', { locale: 'ko' });
    await user.ctx.dispose();
  }
});
