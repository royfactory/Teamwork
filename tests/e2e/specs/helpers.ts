import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  expect,
  test as base,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';

export const PASSWORD = 'weave-dev-1234';
const PG_CONTAINER = process.env.WEAVE_E2E_PG_CONTAINER ?? 'sae-a-weave-postgres-1';
const REDIS_CONTAINER = process.env.WEAVE_E2E_REDIS_CONTAINER ?? 'sae-a-weave-redis-1';

// 테스트마다 만든 브라우저 컨텍스트를 닫는다. 남겨 두면 이전 테스트의 창이 같은 계정으로
// 메시지를 읽음 처리해서(다른 기기 동기화, NOTI-01) 다음 테스트 결과가 바뀐다.
// 로그인 IP 한도(1분 30회)와 쓰기 한도는 따로 검증한다(통합 테스트). E2E는 테스트마다 비우고 시작한다.
// 주의: test.afterEach를 이 모듈 최상위에 두면 모듈 캐시 때문에 처음 import한 spec 파일에만 걸린다.
// 그래서 자동(auto) fixture로 두고, spec은 이 파일의 test를 import한다
const contexts: BrowserContext[] = [];
export const test = base.extend<{ isolate: void }>({
  isolate: [
    // Playwright fixture는 첫 인자를 구조 분해해야 한다 (쓰는 fixture 없음)
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      clearRateLimits();
      await use();
      await Promise.all(contexts.splice(0).map((c) => c.close()));
    },
    { auto: true },
  ],
});
export { expect };

/** 로컬 개발 Redis의 Rate limit 카운터(rl:*)를 비운다 (통합 테스트의 resetWriteLimits와 같은 역할) */
export function clearRateLimits(pattern = 'rl:*') {
  const keys = execFileSync(
    'docker',
    ['exec', REDIS_CONTAINER, 'redis-cli', '--scan', '--pattern', pattern],
    { encoding: 'utf8' },
  )
    .split('\n')
    .filter(Boolean);
  if (keys.length) execFileSync('docker', ['exec', REDIS_CONTAINER, 'redis-cli', 'DEL', ...keys]);
}

/** 로컬 개발 DB에 SQL을 실행하고 결과(탭 구분, 헤더 없음)를 돌려준다. 테스트 준비용 */
export function sql(query: string): string {
  return execFileSync(
    'docker',
    [
      'exec',
      '-i',
      PG_CONTAINER,
      'psql',
      '-U',
      'weave',
      '-d',
      'weave',
      '-At',
      '-F',
      '\t',
      '-v',
      'ON_ERROR_STOP=1',
    ],
    { input: query, encoding: 'utf8' },
  ).trim();
}

export interface Workspace {
  id: string;
  slug: string;
  name: string;
}

/** REST API 클라이언트 (브라우저 컨텍스트의 쿠키 저장소를 같이 쓴다) */
export interface Api {
  userId: string;
  token: string;
  workspaces: Workspace[];
  ws(slug: string): Workspace;
  call<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }>;
  /** 메시지 전송 (사용자당 초당 5건 한도는 비우고 보낸다) */
  send(wid: string, cid: string, text: string): Promise<any>;
  /** 문서(JSON)를 보낸다. extra: threadRootId, alsoSendToChannel 등 */
  sendDoc(
    wid: string,
    cid: string,
    contentJson: unknown,
    extra?: Record<string, unknown>,
  ): Promise<any>;
  channelByName(wid: string, name: string): Promise<any>;
  readAll(): Promise<void>;
}

export async function apiLogin(
  request: APIRequestContext,
  handle: string,
  extra: Record<string, unknown> = {},
): Promise<Api> {
  const r = await request.post('/api/v1/auth/login', {
    data: { email: `${handle}@sae-a.test`, password: PASSWORD, ...extra },
  });
  if (!r.ok()) throw new Error(`login ${handle}: ${r.status()} ${await r.text()}`);
  const login = await r.json();
  const token: string = login.accessToken;
  const call = async <T = any>(method: string, path: string, body?: unknown) => {
    const res = await request.fetch(`/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${token}` },
      ...(body !== undefined ? { data: body } : {}),
    });
    const text = await res.text();
    return { status: res.status(), body: (text ? JSON.parse(text) : undefined) as T };
  };
  const workspaces = (await call<Workspace[]>('GET', '/workspaces')).body;
  let sent = 0;
  const api: Api = {
    userId: login.user.id,
    token,
    workspaces,
    ws: (slug) => workspaces.find((w) => w.slug === slug)!,
    call,
    async send(wid, cid, text) {
      // 초당 5건 한도: 5건마다 카운터를 비운다 (docker exec 호출을 줄인다)
      if (sent++ % 5 === 0) clearRateLimits(`rl:msg:${login.user.id}`);
      const res = await call('POST', `/workspaces/${wid}/channels/${cid}/messages`, {
        clientMsgId: randomUUID(),
        contentJson: doc(text),
      });
      if (res.status !== 201 && res.status !== 200)
        throw new Error(`send: ${res.status} ${JSON.stringify(res.body)}`);
      return res.body;
    },
    async sendDoc(wid, cid, contentJson, extra = {}) {
      if (sent++ % 5 === 0) clearRateLimits(`rl:msg:${login.user.id}`);
      const res = await call('POST', `/workspaces/${wid}/channels/${cid}/messages`, {
        clientMsgId: randomUUID(),
        contentJson,
        ...extra,
      });
      if (res.status !== 201 && res.status !== 200)
        throw new Error(`sendDoc: ${res.status} ${JSON.stringify(res.body)}`);
      return res.body;
    },
    async channelByName(wid, name) {
      const boot = (await call('GET', `/workspaces/${wid}/bootstrap`)).body;
      return boot.channels.find((c: { name: string | null }) => c.name === name);
    },
    async readAll() {
      for (const w of workspaces) await call('POST', `/workspaces/${w.id}/read-all`);
    },
  };
  return api;
}

/** 문단 하나짜리 문서. 조각: 글자 또는 멘션 노드 */
export const docOf = (...parts: Array<string | Record<string, unknown>>) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: parts.map((p) => (typeof p === 'string' ? { type: 'text', text: p } : p)),
    },
  ],
});
export const mentionUser = (userId: string) => ({
  type: 'mention',
  attrs: { kind: 'user', userId },
});

export const doc = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const apis = new WeakMap<Page, Api>();
/** loginAs로 연 페이지의 REST 클라이언트 */
export const apiOf = (page: Page) => apis.get(page)!;

export async function newContext(browser: Browser, options: BrowserContextOptions = {}) {
  const ctx = await browser.newContext(options);
  contexts.push(ctx);
  return ctx;
}

/**
 * 더미 계정으로 로그인하고 #general이 열릴 때까지 기다린다.
 * 기본으로 로그인 직후 모든 워크스페이스를 "전체 읽음"으로 맞춘다: 이전 테스트에서 쌓인 안 읽은 메시지가 있으면
 * 대화방이 첫 안 읽은 메시지 위치로 열려(MSG-09) 새 메시지가 가상 목록 밖에 생기기 때문이다.
 * ui: true면 로그인 화면으로 로그인한다(AUTH-02, AUTH-06 브라우저 시간대)
 */
export async function loginAs(
  browser: Browser,
  handle: string,
  opts: {
    ui?: boolean;
    readAll?: boolean;
    context?: BrowserContextOptions;
    path?: string;
    beforeGoto?: (page: Page) => void;
  } = {},
): Promise<Page> {
  const ctx = await newContext(browser, opts.context);
  const page = await ctx.newPage();
  const api = await apiLogin(ctx.request, handle);
  if (opts.readAll !== false) await api.readAll();
  apis.set(page, api);
  opts.beforeGoto?.(page);
  if (opts.ui) {
    // API 로그인으로 받은 쿠키를 지우고 화면으로 로그인한다
    await ctx.clearCookies();
    await page.goto('/');
    await page.getByLabel('이메일').fill(`${handle}@sae-a.test`);
    await page.getByLabel('비밀번호').fill(PASSWORD);
    await page.getByRole('button', { name: '로그인', exact: true }).click();
  } else {
    await page.goto(opts.path ?? '/');
  }
  // 개발 서버(Vite)는 모듈을 하나씩 보낸다. 창 4개를 동시에 열면 bootstrap(≤160ms) 뒤 첫 화면까지
  // 3.5~4.4초가 걸려(창 하나면 1.7~1.9초) 기본 5초에 아슬아슬하다. 화면이 뜰 때까지 15초 기다린다
  if (!opts.path)
    await expect(page.getByRole('heading', { level: 2, name: 'general' })).toBeVisible({
      timeout: 15_000,
    });
  return page;
}

export const composer = (page: Page) => page.getByRole('textbox', { name: '메시지 입력' });
export const sidebar = (page: Page) => page.getByRole('complementary', { name: '대화방 목록' });
export const sidebarLink = (page: Page, name: string) =>
  sidebar(page).getByRole('link', { name, exact: true });
export const rail = (page: Page) => page.getByRole('navigation', { name: '워크스페이스' });

export async function openChannel(page: Page, name: string) {
  await sidebar(page).getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
}

export async function sendMessage(page: Page, text: string) {
  await composer(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

// 본문 메시지 목록. 스레드 패널에도 role=log("스레드")가 있으므로 test id로 고른다
export const messageLog = (page: Page) => page.getByTestId('message-list');
export const threadPanel = (page: Page) => page.getByRole('complementary', { name: '스레드' });
export const threadLog = (page: Page) => threadPanel(page).getByRole('log', { name: '스레드' });
export const messageRow = (page: Page, text: string) =>
  messageLog(page).locator('[data-seq]', { hasText: text });
let counter = 0;
export const unique = (prefix: string) =>
  `${prefix} ${Date.now().toString(36)}${(counter++).toString(36)}`;
/** 채널 이름용 (영소문자·숫자·-) */
export const uniqueName = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}${(counter++).toString(36)}`;

/** API로 채널을 만들고 멤버를 넣는다 */
export async function createChannel(
  api: Api,
  wid: string,
  name: string,
  memberIds: string[] = [],
  type: 'public' | 'private' = 'public',
) {
  const r = await api.call('POST', `/workspaces/${wid}/channels`, { name, type, memberIds });
  if (r.status !== 201 && r.status !== 200)
    throw new Error(`create channel: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as { id: string; name: string };
}

/** 사용자 handle → id (같은 워크스페이스 멤버 목록에서) */
export async function userIds(api: Api, wid: string, emails: string[]) {
  const boot = (await api.call('GET', `/workspaces/${wid}/bootstrap`)).body;
  const users = boot.users as Array<{ id: string; email: string }>;
  return emails.map((h) => users.find((u) => u.email === `${h}@sae-a.test`)!.id);
}
