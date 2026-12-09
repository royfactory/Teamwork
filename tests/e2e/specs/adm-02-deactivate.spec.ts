import type { Page } from '@playwright/test';
import {
  apiOnly,
  escapeRe,
  join,
  memberMenuButton,
  memberRow,
  openWorkspace,
  patchMember,
  railLink,
  tempUser,
  testWorkspace,
} from './adm';
import {
  apiLogin,
  apiOf,
  composer,
  createChannel,
  expect,
  loginAs,
  messageLog,
  messageRow,
  openChannel,
  sidebar,
  test,
  unique,
  uniqueName,
} from './helpers';

// ADM-02 멤버 비활성화. 대상은 테스트마다 새 워크스페이스(zack 소유)의 멤버로만 쓴다.
// 비활성화는 그 워크스페이스만 막는다(D-ADM02): 같은 연결로 다른 워크스페이스는 계속 실시간으로 쓴다

test.describe.configure({ timeout: 120_000 });

const REALTIME_BANNER = '연결 중… 다시 연결되면 놓친 메시지를 받아옵니다.';
const deactivatedNotice = (wsName: string) =>
  `${wsName} 워크스페이스에서 계정이 비활성화되었습니다. 다시 사용하려면 관리자에게 문의하세요.`;

/** 페이지가 연 WebSocket 수 (/ws) */
function countSockets(page: Page) {
  const c = { n: 0 };
  page.on('websocket', (ws) => {
    if (/\/ws(\?|$)/.test(ws.url())) c.n++;
  });
  return c;
}
/** 페이지 수준 WS 차단 (m4-sync와 같은 방식) */
function wsGate(page: Page) {
  const gate = { refuse: false };
  void page.routeWebSocket(/\/ws(\?|$)/, (ws) => {
    if (gate.refuse) void ws.close({ code: 1006 });
    else ws.connectToServer();
  });
  return gate;
}
const drop = (p: Page) =>
  p.evaluate(() =>
    (window as unknown as { __weaveRealtime: { drop(): void } }).__weaveRealtime.drop(),
  );

test('ADM-02 비활성화하면 B 화면은 그 워크스페이스에서 안내와 함께 빠지고, 같은 연결로 다른 워크스페이스는 실시간으로 계속 쓴다. 과거 메시지에는 "(비활성화됨)"', async ({
  browser,
}) => {
  let sockets!: ReturnType<typeof countSockets>;
  const [zack, paulPage] = await Promise.all([
    loginAs(browser, 'zack'),
    loginAs(browser, 'paul', { beforeGoto: (p) => (sockets = countSockets(p)) }),
  ]);
  const owner = apiOf(zack);
  const paul = apiOf(paulPage);
  const bob = await apiOnly(browser, 'bob');
  const ws = await testWorkspace(owner, [paul]);
  const saeA = paul.ws('sae-a');
  // 다른 워크스페이스(sae-a)에서 paul이 들어 있는 채널
  const other = await createChannel(bob, saeA.id, uniqueName('qa-adm02-other'), [paul.userId]);
  // paul이 남긴 과거 메시지
  const past = unique('adm02 과거 메시지');
  await paul.send(ws.id, ws.generalId, past);

  await openWorkspace(zack, ws, `/c/${ws.generalId}`);
  await expect(messageRow(zack, past)).toContainText('우진');
  await openWorkspace(paulPage, ws, `/c/${ws.generalId}`);
  await expect(messageRow(paulPage, past)).toBeVisible();
  const socketsBefore = sockets.n;
  expect(socketsBefore).toBeGreaterThan(0);

  // zack(별도 탭)이 관리 화면에서 비활성화 (UX-03 확인)
  const adminTab = await loginAs(browser, 'zack', { path: `/w/${ws.id}/admin?tab=members` });
  await expect(memberRow(adminTab, '우진')).toBeVisible({ timeout: 15_000 });
  await memberMenuButton(adminTab, '우진').click();
  await adminTab.getByRole('menuitem', { name: '비활성화' }).click();
  const confirm = adminTab.getByRole('dialog', { name: '우진님을 비활성화할까요?' });
  await expect(confirm).toContainText('(비활성화됨)');
  await confirm.getByRole('button', { name: '비활성화' }).click();
  await expect(
    adminTab.getByRole('status').filter({ hasText: '우진님을 비활성화했습니다.' }),
  ).toBeVisible();
  await expect(memberRow(adminTab, '우진')).toContainText('비활성화됨');
  // 확인 대화상자를 닫은 뒤 포커스가 그 줄의 메뉴 버튼으로 돌아와야 한다 (키보드 사용자)
  const active = await adminTab.evaluate(
    () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName,
  );
  expect.soft(active, '비활성화 확인 뒤 포커스 위치').toBe('우진 관리');

  // B 화면: 그 워크스페이스에서 빠지고 안내
  await expect(paulPage).not.toHaveURL(new RegExp(ws.id), { timeout: 10_000 });
  await expect(
    paulPage.getByRole('status').filter({ hasText: deactivatedNotice(ws.name) }),
  ).toBeVisible();
  await expect(railLink(paulPage, ws.name)).toHaveCount(0);
  // REST도 막힌다
  expect((await paul.call('GET', `/workspaces/${ws.id}/bootstrap`)).status).toBeGreaterThanOrEqual(
    403,
  );

  // 같은 연결로 sae-a는 실시간 (페이지를 다시 불러오지 않고 레일로 옮긴다)
  await railLink(paulPage, '세아상역').click();
  await expect(sidebar(paulPage).getByRole('heading', { level: 1 })).toHaveText('세아상역');
  await openChannel(paulPage, other.name);
  const live = unique('adm02 다른 워크스페이스 실시간');
  await bob.send(saeA.id, other.id, live);
  await expect(messageLog(paulPage).getByText(live)).toBeVisible();
  expect(sockets.n, '비활성화 뒤 새 WebSocket을 열지 않았다(같은 연결)').toBe(socketsBefore);

  // 다른 멤버 화면: 과거 메시지가 남고 "(비활성화됨)" (실시간, 새로고침 뒤에도)
  await expect(messageRow(zack, past)).toContainText('우진 (비활성화됨)');
  await zack.reload();
  await expect(messageRow(zack, past)).toContainText('우진 (비활성화됨)', { timeout: 15_000 });
});

test('ADM-02 비활성화된 멤버는 멘션 자동완성·DM 대상·빠른 전환기에서 빠진다 (활성 멤버는 나온다)', async ({
  browser,
}) => {
  const zack = await loginAs(browser, 'zack');
  const owner = apiOf(zack);
  const [paul, quinn] = await Promise.all([apiOnly(browser, 'paul'), apiOnly(browser, 'quinn')]);
  const ws = await testWorkspace(owner, [paul, quinn]);
  await patchMember(owner, ws.id, paul.userId, { status: 'deactivated' });
  await openWorkspace(zack, ws, `/c/${ws.generalId}`);

  // 멘션 자동완성
  const people = zack.getByRole('listbox', { name: '사람 제안' });
  await composer(zack).click();
  await zack.keyboard.type('@안소');
  await expect(people.getByRole('option').first()).toContainText('안소율');
  for (let i = 0; i < 2; i++) await zack.keyboard.press('Backspace');
  await zack.keyboard.type('황우');
  await expect(people.getByRole('option', { name: /황우진|우진/ })).toHaveCount(0);
  await zack.keyboard.press('Escape');
  await composer(zack).clear();

  // DM 대상
  await zack.getByRole('button', { name: '새 메시지', exact: true }).click();
  const dm = zack.getByRole('dialog', { name: '새 메시지' });
  const find = dm.getByRole('textbox', { name: '이름으로 찾기' });
  await find.fill('안소율');
  await expect(dm.getByRole('option', { name: /안소율/ })).toBeVisible();
  await find.fill('황우진');
  await expect(dm.getByRole('option', { name: /황우진/ })).toHaveCount(0);
  await find.fill('paul');
  await expect(dm.getByRole('option', { name: /황우진/ })).toHaveCount(0);
  await zack.keyboard.press('Escape');

  // 빠른 전환기 (서버 결과 포함)
  await zack.keyboard.press('ControlOrMeta+k');
  const sw = zack.getByRole('dialog', { name: '빠른 전환' });
  const input = sw.getByRole('combobox', { name: '대화방이나 사람 찾기' });
  await input.fill('안소율');
  await expect(sw.getByRole('listbox', { name: '사람' }).getByRole('option').first()).toContainText(
    '안소율',
  );
  const qs = zack.waitForResponse((r) => r.url().includes('/quick-switch'));
  await input.fill('황우진');
  await qs.catch(() => {});
  await expect(sw.getByRole('option', { name: /황우진/ })).toHaveCount(0);
  // 서버 응답에도 없다
  const r = await owner.call(
    'GET',
    `/workspaces/${ws.id}/quick-switch?q=${encodeURIComponent('황우진')}`,
  );
  if (r.status === 200) expect(JSON.stringify(r.body)).not.toContain(paul.userId);
});

test('ADM-02 다시 활성화하면 비공개 채널을 포함한 이전 채널 멤버십이 돌아온다', async ({
  browser,
}) => {
  const [zack, paulPage] = await Promise.all([loginAs(browser, 'zack'), loginAs(browser, 'paul')]);
  const owner = apiOf(zack);
  const paul = apiOf(paulPage);
  const ws = await testWorkspace(owner, [paul]);
  const priv = await createChannel(
    owner,
    ws.id,
    uniqueName('qa-adm02-priv'),
    [paul.userId],
    'private',
  );
  const pub = await createChannel(owner, ws.id, uniqueName('qa-adm02-pub'), [paul.userId]);
  await patchMember(owner, ws.id, paul.userId, { status: 'deactivated' });
  expect((await paul.call('GET', `/workspaces/${ws.id}/bootstrap`)).status).toBeGreaterThanOrEqual(
    403,
  );

  await openWorkspace(zack, ws, '/admin?tab=members');
  await memberMenuButton(zack, '우진').click();
  await zack.getByRole('menuitem', { name: '다시 활성화' }).click();
  await expect(
    zack.getByRole('status').filter({ hasText: '우진님을 다시 활성화했습니다.' }),
  ).toBeVisible();
  await expect(memberRow(zack, '우진')).toContainText('활성');

  await openWorkspace(paulPage, ws);
  await expect(sidebar(paulPage).getByRole('link', { name: priv.name, exact: true })).toBeVisible();
  await expect(sidebar(paulPage).getByRole('link', { name: pub.name, exact: true })).toBeVisible();
  // 비공개 채널 내용도 다시 읽을 수 있다
  const m = unique('adm02 재활성화 뒤');
  await owner.send(ws.id, priv.id, m);
  await openChannel(paulPage, priv.name);
  await expect(messageLog(paulPage).getByText(m)).toBeVisible();
});

test('ADM-02 RT-03 연결이 끊긴 사이 비활성화되면, 다시 연결했을 때 B 화면이 그 워크스페이스에서 빠진다', async ({
  browser,
}) => {
  let gate!: ReturnType<typeof wsGate>;
  const zack = await loginAs(browser, 'zack');
  const quinnPage = await loginAs(browser, 'quinn', { beforeGoto: (p) => (gate = wsGate(p)) });
  const owner = apiOf(zack);
  const quinn = apiOf(quinnPage);
  const ws = await testWorkspace(owner, [quinn]);
  await openWorkspace(quinnPage, ws, `/c/${ws.generalId}`);
  // 실시간 연결이 열린 것을 확인한 뒤 끊는다
  const hello = unique('adm02 연결 확인');
  await owner.send(ws.id, ws.generalId, hello);
  await expect(messageLog(quinnPage).getByText(hello)).toBeVisible({ timeout: 15_000 });

  gate.refuse = true;
  await drop(quinnPage);
  await expect(quinnPage.getByText(REALTIME_BANNER)).toBeVisible();
  // 끊긴 동안 비활성화 → member.deactivated를 받지 못한다
  await patchMember(owner, ws.id, quinn.userId, { status: 'deactivated' });
  gate.refuse = false;
  await expect(quinnPage.getByText(REALTIME_BANNER)).toBeHidden({ timeout: 60_000 });
  await expect(quinnPage).not.toHaveURL(new RegExp(ws.id), { timeout: 15_000 });
  const notice = quinnPage
    .getByRole('status')
    .filter({ has: quinnPage.getByRole('button', { name: '안내 닫기' }) });
  await expect(notice).toBeVisible();
  // 온라인 비활성화와 같은 안내(워크스페이스 이름 포함)여야 한다. 지금은 일반 문구로 덮인다(보고함)
  await expect.soft(notice).toHaveText(new RegExp(escapeRe(deactivatedNotice(ws.name))));
  await expect(railLink(quinnPage, ws.name)).toHaveCount(0);
});

test('ADM-02 비활성화로 활성 워크스페이스가 하나도 남지 않으면 세션이 폐기되고 로그아웃된다', async ({
  browser,
}) => {
  const zack = await loginAs(browser, 'zack');
  const owner = apiOf(zack);
  const handle = tempUser('QA 단독');
  const ws = await testWorkspace(owner);
  const page = await loginAs(browser, handle, { path: '/' });
  const api = apiOf(page);
  await join(api, ws.token);
  await openWorkspace(page, ws, `/c/${ws.generalId}`);
  const hello = unique('adm02 연결 확인');
  await owner.send(ws.id, ws.generalId, hello);
  await expect(messageLog(page).getByText(hello)).toBeVisible({ timeout: 15_000 });

  await patchMember(owner, ws.id, api.userId, { status: 'deactivated' });
  // 로그인 화면으로 (session.revoked)
  await expect(page.getByLabel('이메일')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: '로그인', exact: true })).toBeVisible();
  // 이전 토큰·Refresh 쿠키도 쓸 수 없다
  expect((await api.call('GET', '/workspaces')).status).toBe(401);
  expect((await page.context().request.post('/api/v1/auth/refresh')).status()).toBe(401);
  // 다시 로그인은 되지만 쓸 워크스페이스가 없다 (계정 자체는 막지 않는다, D-ADM02)
  const again = await apiLogin(page.context().request, handle);
  expect(again.workspaces.map((w) => w.id)).not.toContain(ws.id);
});
