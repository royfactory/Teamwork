import { type Page } from '@playwright/test';
import {
  apiOf,
  createChannel,
  expect,
  loginAs,
  openChannel,
  PASSWORD,
  rail,
  sidebar,
  sidebarLink,
  sql,
  test,
  uniqueName,
  userIds,
} from './helpers';

const railLink = (page: Page, name: string | RegExp) =>
  rail(page).getByRole('link', { name: typeof name === 'string' ? new RegExp(`^${name}`) : name });
const workspaceTitle = (page: Page) => sidebar(page).getByRole('heading', { level: 1 });

async function openSettings(page: Page, tab: '프로필' | '보안') {
  await rail(page).getByRole('button', { name: '설정' }).click();
  const dialog = page.getByRole('dialog', { name: '설정' });
  await dialog.getByRole('tab', { name: tab }).click();
  return dialog;
}

// ───────────────────────────── AUTH-02
test('AUTH-02 로그인 후 마지막으로 보던 워크스페이스와 대화방으로 이동한다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  await openChannel(alice, 'random');
  await railLink(alice, '세아위브 개발팀').click();
  await expect(workspaceTitle(alice)).toHaveText('세아위브 개발팀');
  await openChannel(alice, 'dev');
  await rail(alice).getByRole('button', { name: '로그아웃' }).click();
  await expect(alice.getByLabel('이메일')).toBeVisible();
  await alice.getByLabel('이메일').fill('alice@sae-a.test');
  await alice.getByLabel('비밀번호').fill(PASSWORD);
  await alice.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(alice.getByRole('heading', { level: 2, name: 'dev' })).toBeVisible();
  await expect(workspaceTitle(alice)).toHaveText('세아위브 개발팀');
  // 다른 워크스페이스로 가면 그 워크스페이스에서 마지막으로 보던 대화방(#random)이 열린다 (WS-02)
  await railLink(alice, '세아상역').click();
  await expect(alice.getByRole('heading', { level: 2, name: 'random' })).toBeVisible();
});

// ───────────────────────────── AUTH-05
test('AUTH-05 설정 > 보안에서 로그인된 기기 목록(기기 종류, 마지막 접속 시각, 대략적 위치)을 본다', async ({
  browser,
}) => {
  const a = await loginAs(browser, 'iris');
  await apiOf(a).call('POST', '/me/sessions/revoke-others');
  await loginAs(browser, 'iris');
  const dialog = await openSettings(a, '보안');
  const list = dialog.getByRole('list', { name: '로그인된 기기' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  const current = list.getByRole('listitem').filter({ hasText: '현재 기기' });
  await expect(current).toHaveCount(1);
  for (const item of await list.getByRole('listitem').all()) {
    await expect(item).toContainText('웹 브라우저'); // 기기 종류
    await expect(item).toContainText(/마지막 접속: \d{4}년/); // 마지막 접속 시각
    await expect(item).toContainText('대략적 위치:'); // 대략적 위치
  }
});

test('AUTH-05 개별 기기를 로그아웃하면 그 기기는 로그인 화면으로 돌아간다', async ({ browser }) => {
  const a = await loginAs(browser, 'kate');
  await apiOf(a).call('POST', '/me/sessions/revoke-others');
  const b = await loginAs(browser, 'kate');
  const dialog = await openSettings(a, '보안');
  const signOut = dialog.getByRole('button', { name: /^웹 브라우저.* 로그아웃$/ });
  await expect(signOut).toHaveCount(1);
  await signOut.click();
  await expect(dialog.getByRole('status')).toHaveText('로그아웃했습니다');
  await expect(dialog.getByText('다른 기기에서 로그인한 기록이 없습니다.')).toBeVisible();
  // 세션이 끝난 기기: WebSocket이 끊기고, 다시 연결하려다 401 → 로그인 화면
  await expect(b.getByLabel('이메일')).toBeVisible({ timeout: 15_000 });
  // 로그아웃한 쪽은 계속 쓸 수 있다
  await a.reload();
  await expect(a.getByRole('heading', { level: 2, name: 'general' })).toBeVisible();
});

test('AUTH-05 "다른 모든 기기에서 로그아웃"은 확인을 거쳐 현재 기기를 뺀 모든 기기를 로그아웃한다', async ({
  browser,
}) => {
  const a = await loginAs(browser, 'leo');
  await apiOf(a).call('POST', '/me/sessions/revoke-others');
  const [b, c] = [await loginAs(browser, 'leo'), await loginAs(browser, 'leo')];
  const dialog = await openSettings(a, '보안');
  await dialog.getByRole('button', { name: '다른 모든 기기에서 로그아웃' }).click();
  const confirm = dialog.getByRole('group', {
    name: /현재 기기를 뺀 모든 기기에서 로그아웃할까요/,
  });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: '다른 모든 기기에서 로그아웃' }).click();
  await expect(dialog.getByRole('status')).toHaveText('기기 2대에서 로그아웃했습니다');
  await expect(b.getByLabel('이메일')).toBeVisible({ timeout: 15_000 });
  await expect(c.getByLabel('이메일')).toBeVisible({ timeout: 15_000 });
  await a.reload();
  await expect(a.getByRole('heading', { level: 2, name: 'general' })).toBeVisible();
});

// ───────────────────────────── AUTH-06
test('AUTH-06 이름, 표시 이름, 직함, 시간대를 편집하고 저장하면 새로고침 후에도 유지된다 (아바타 제외)', async ({
  browser,
}) => {
  const mia = await loginAs(browser, 'mia');
  const suffix = Date.now().toString(36);
  try {
    const dialog = await openSettings(mia, '프로필');
    await dialog.getByRole('textbox', { name: '이름', exact: true }).fill(`서지아${suffix}`);
    await dialog.getByRole('textbox', { name: '표시 이름' }).fill(`지아${suffix}`);
    await dialog.getByRole('textbox', { name: '직함' }).fill(`마케팅 ${suffix}`);
    await dialog.getByRole('combobox', { name: '시간대' }).selectOption('Asia/Jakarta');
    await dialog.getByRole('button', { name: '저장' }).click();
    await expect(dialog.getByRole('status')).toHaveText('저장했습니다');
    await mia.reload();
    await expect(mia.getByRole('heading', { level: 2, name: 'general' })).toBeVisible();
    const again = await openSettings(mia, '프로필');
    await expect(again.getByRole('textbox', { name: '이름', exact: true })).toHaveValue(
      `서지아${suffix}`,
    );
    await expect(again.getByRole('textbox', { name: '표시 이름' })).toHaveValue(`지아${suffix}`);
    await expect(again.getByRole('textbox', { name: '직함' })).toHaveValue(`마케팅 ${suffix}`);
    await expect(again.getByRole('combobox', { name: '시간대' })).toHaveValue('Asia/Jakarta');
  } finally {
    await apiOf(mia).call('PATCH', '/me', {
      name: '서지아',
      displayName: null,
      title: '마케팅',
      timezone: 'Asia/Seoul',
    });
  }
});

test('AUTH-06 시간대 기본값은 브라우저 시간대다', async ({ browser }) => {
  // paul은 시간대를 직접 고른 적이 없는 계정. 로그인할 때 브라우저 시간대를 보낸다
  const paul = await loginAs(browser, 'paul', {
    ui: true,
    context: { timezoneId: 'America/New_York' },
  });
  const dialog = await openSettings(paul, '프로필');
  const tz = dialog.getByRole('combobox', { name: '시간대' });
  await expect(tz).toHaveValue('America/New_York');
  // 정식 IANA 이름이 목록에 있다 (Chromium의 Intl 목록은 Asia/Saigon 같은 옛 이름을 준다)
  for (const zone of ['Asia/Ho_Chi_Minh', 'Asia/Kolkata', 'Asia/Seoul'])
    await expect(tz.locator(`option[value="${zone}"]`)).toHaveCount(1);
  await expect(dialog.getByText('이 브라우저의 시간대: America/New_York')).toBeVisible();
  // 다른 시간대를 고르면 "브라우저 시간대로 맞추기"가 나타나고, 누르면 되돌린다
  await expect(dialog.getByRole('button', { name: '브라우저 시간대로 맞추기' })).toHaveCount(0);
  await tz.selectOption('Asia/Seoul');
  await dialog.getByRole('button', { name: '브라우저 시간대로 맞추기' }).click();
  await expect(tz).toHaveValue('America/New_York');
});

// ───────────────────────────── WS-02
test('WS-02 좌측 레일에 참여한 워크스페이스 아이콘이 나열된다', async ({ browser }) => {
  const alice = await loginAs(browser, 'alice');
  const links = rail(alice).getByRole('link');
  await expect(links).toHaveCount(2);
  await expect(railLink(alice, '세아상역')).toHaveAttribute('aria-current', 'page');
  await expect(railLink(alice, '세아위브 개발팀')).toBeVisible();
  // dan은 세아상역에만 있다
  const dan = await loginAs(browser, 'dan');
  await expect(rail(dan).getByRole('link')).toHaveCount(1);
});

test('WS-02 다른 워크스페이스에 새 메시지가 오면 레일 아이콘에 안 읽음 점이, 멘션이 있으면 수 뱃지가 붙는다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const bob = apiOf(await loginAs(browser, 'bob'));
  const dev = bob.ws('weave-dev');
  const devItem = rail(alice)
    .getByRole('listitem')
    .filter({ has: alice.getByRole('link', { name: /^세아위브 개발팀/ }) });
  await expect(railLink(alice, '세아위브 개발팀')).toHaveAccessibleName('세아위브 개발팀');
  await expect(devItem.getByTestId('rail-unread-dot')).toHaveCount(0);
  const channel = await bob.channelByName(dev.id, '배포');
  const m = await bob.send(dev.id, channel.id, `레일 점 ${Date.now()}`);
  // 실시간: 새로고침 없이 점이 켜진다
  await expect(railLink(alice, '세아위브 개발팀')).toHaveAccessibleName(
    '세아위브 개발팀, 안 읽은 메시지 있음',
    { timeout: 3_000 },
  );
  await expect(devItem.getByTestId('rail-unread-dot')).toBeVisible();
  // 멘션(MSG-03은 M2)은 mention_inbox에 직접 넣어 만든다 → 레일 뱃지
  const aliceId = apiOf(alice).userId;
  sql(
    `INSERT INTO mention_inbox (user_id, message_id, workspace_id, channel_id, seq) VALUES ('${aliceId}', '${m.id}', '${dev.id}', '${channel.id}', ${m.seq})`,
  );
  await alice.reload();
  await expect(railLink(alice, '세아위브 개발팀')).toHaveAccessibleName(
    '세아위브 개발팀, 안 읽은 메시지 있음, 멘션 1개',
  );
  await expect(devItem.getByText('1', { exact: true })).toBeVisible();
  await apiOf(alice).readAll();
});

test('WS-02 Ctrl/Cmd + 1~9로 전환하고, 전환해도 각 워크스페이스에서 마지막으로 보던 대화방을 기억한다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  await openChannel(alice, 'random');
  await alice.keyboard.press('ControlOrMeta+2');
  await expect(workspaceTitle(alice)).toHaveText('세아위브 개발팀');
  await openChannel(alice, '배포');
  await alice.keyboard.press('ControlOrMeta+1');
  await expect(workspaceTitle(alice)).toHaveText('세아상역');
  await expect(alice.getByRole('heading', { level: 2, name: 'random' })).toBeVisible();
  await alice.keyboard.press('ControlOrMeta+2');
  await expect(alice.getByRole('heading', { level: 2, name: '배포' })).toBeVisible();
  // 없는 번호(3)는 아무것도 하지 않는다
  await alice.keyboard.press('ControlOrMeta+3');
  await expect(workspaceTitle(alice)).toHaveText('세아위브 개발팀');
});

test('WS-02 모든 워크스페이스의 실시간 이벤트(뱃지 갱신)를 WebSocket 연결 하나로 받는다', async ({
  browser,
}) => {
  // 개발 모드(React StrictMode)는 effect를 두 번 돌려서 처음 연결 하나를 바로 닫는다. 동시에 열린 연결 수를 센다
  const sockets: Array<{ url: string; closed: boolean }> = [];
  const alice = await loginAs(browser, 'alice', {
    beforeGoto: (p) =>
      p.on('websocket', (ws) => {
        if (!ws.url().includes('/ws?ticket=')) return; // Vite HMR 소켓 제외
        const s = { url: ws.url(), closed: false };
        sockets.push(s);
        ws.on('close', () => (s.closed = true));
      }),
  });
  await expect(rail(alice)).toBeVisible();
  await expect.poll(() => sockets.length).toBeGreaterThan(0);
  const createdAtStart = sockets.length;
  const bob = apiOf(await loginAs(browser, 'bob'));
  const sae = bob.ws('sae-a');
  const dev = bob.ws('weave-dev');
  await railLink(alice, '세아위브 개발팀').click();
  await expect(workspaceTitle(alice)).toHaveText('세아위브 개발팀');
  // 지금 보는 곳은 weave-dev. 세아상역 #random에 온 메시지가 레일 점으로 온다
  await bob.send(sae.id, (await bob.channelByName(sae.id, 'random')).id, `WS 하나 ${Date.now()}`);
  await expect(railLink(alice, '세아상역')).toHaveAccessibleName('세아상역, 안 읽은 메시지 있음', {
    timeout: 3_000,
  });
  await railLink(alice, '세아상역').click();
  await expect(workspaceTitle(alice)).toHaveText('세아상역');
  await bob.send(dev.id, (await bob.channelByName(dev.id, '배포')).id, `WS 하나 ${Date.now()}`);
  await expect(railLink(alice, '세아위브 개발팀')).toHaveAccessibleName(
    '세아위브 개발팀, 안 읽은 메시지 있음',
    { timeout: 3_000 },
  );
  // 워크스페이스를 전환해도 새로 연결하지 않는다 (다른 워크스페이스 이벤트도 같은 연결로 온다)
  expect(sockets).toHaveLength(createdAtStart);
  await apiOf(alice).readAll();
});

test('WS-02 앱이 열어 둔 실시간 WebSocket은 하나뿐이다 (stop/start 경쟁으로 연결이 새지 않는다)', async ({
  browser,
}) => {
  const sockets: Array<{ closed: boolean }> = [];
  const alice = await loginAs(browser, 'alice', {
    beforeGoto: (p) =>
      p.on('websocket', (ws) => {
        if (!ws.url().includes('/ws?ticket=')) return;
        const s = { closed: false };
        sockets.push(s);
        ws.on('close', () => (s.closed = true));
      }),
  });
  await expect(rail(alice)).toBeVisible();
  // 연결이 자리 잡을 때까지(열린 연결 수가 1이 될 때까지) 기다린다
  await expect.poll(() => sockets.filter((s) => !s.closed).length, { timeout: 10_000 }).toBe(1);
});

// ───────────────────────────── NOTI-01 99+
test('NOTI-01 멘션 수가 99를 넘으면 레일과 사이드바에 "99+"로 표시한다', async ({ browser }) => {
  const alice = await loginAs(browser, 'alice');
  const bob = apiOf(await loginAs(browser, 'bob'));
  const dev = bob.ws('weave-dev');
  const [aliceId] = await userIds(bob, dev.id, ['alice']);
  const c = await createChannel(bob, dev.id, uniqueName('mention-99'), [aliceId!]);
  const ids: Array<{ id: string; seq: number }> = [];
  for (let i = 0; i < 100; i++) ids.push(await bob.send(dev.id, c.id, `멘션 ${i}`));
  sql(
    `INSERT INTO mention_inbox (user_id, message_id, workspace_id, channel_id, seq) VALUES ${ids
      .map((m) => `('${aliceId}', '${m.id}', '${dev.id}', '${c.id}', ${m.seq})`)
      .join(',')}`,
  );
  await alice.reload();
  const link = railLink(alice, '세아위브 개발팀');
  await expect(link).toHaveAccessibleName('세아위브 개발팀, 안 읽은 메시지 있음, 멘션 100개');
  await expect(
    rail(alice)
      .getByRole('listitem')
      .filter({ has: alice.getByRole('link', { name: /^세아위브 개발팀/ }) })
      .getByText('99+', { exact: true }),
  ).toHaveText('99+');
  await link.click();
  const item = sidebar(alice).getByRole('link', { name: new RegExp(`^${c.name}`) });
  await expect(item).toHaveAccessibleName(/멘션 100개/);
  await expect(item.getByText('99+', { exact: true })).toBeVisible();
  await apiOf(alice).readAll();
  await expect(sidebarLink(alice, 'general')).toBeVisible();
});
