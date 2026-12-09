import type { Browser, Page } from '@playwright/test';
import {
  apiOf,
  composer,
  createChannel,
  expect,
  loginAs,
  rail,
  sidebar,
  test,
  threadPanel,
  unique,
  uniqueName,
  userIds,
} from './helpers';

const heading = (page: Page, name: string | RegExp) =>
  page.getByRole('heading', { level: 2, name });
async function openUrl(page: Page, path: string, name: string | RegExp) {
  await page.goto(path);
  await expect(heading(page, name)).toBeVisible({ timeout: 15_000 });
}
/** alice 사이드바의 bob DM 항목 (DM이 없으면 만든다) */
async function dmWithBob(browser: Browser) {
  const [alice, bob] = await Promise.all([loginAs(browser, 'alice'), loginAs(browser, 'bob')]);
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  await api.call('POST', `/workspaces/${wid}/conversations/dm`, { userIds: [bobId] });
  await alice.reload();
  const link = sidebar(alice).getByRole('link', { name: '이민준', exact: true });
  await expect(link).toBeVisible({ timeout: 15_000 });
  return { alice, bob, api, wid, link, dot: link.locator('[data-presence]') };
}
const meMenu = (page: Page) => rail(page).getByRole('button', { name: /^내 상태와 프로필/ });

// ───────────────────────────── PRES-01 · CH-08
test('PRES-01 CH-08 활성 클라이언트가 있으면 DM 항목에 온라인 점, 직접 "자리 비움"으로 바꾸면 빈 원, "자동으로 바꾸기"로 되돌린다', async ({
  browser,
}) => {
  const { bob, dot } = await dmWithBob(browser);
  await expect(dot).toHaveAttribute('data-presence', 'online', { timeout: 5_000 });
  const fill = await dot.evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect(meMenu(bob)).toHaveAccessibleName(/^내 상태와 프로필 \(접속 중\) · /);
  await meMenu(bob).click();
  await bob.getByRole('menuitem', { name: '자리 비움으로 설정' }).click();
  await expect(meMenu(bob)).toHaveAccessibleName(/^내 상태와 프로필 \(자리 비움\) · /);
  await expect(dot).toHaveAttribute('data-presence', 'away', { timeout: 5_000 });
  expect(await dot.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(fill); // 채운 원 → 빈 원
  await meMenu(bob).click();
  await bob.getByRole('menuitem', { name: '자동으로 바꾸기' }).click();
  await expect(dot).toHaveAttribute('data-presence', 'online', { timeout: 5_000 });
});

test('PRES-01 연결된 클라이언트가 없으면 오프라인(점 없음). 잠깐 끊겼다가 30초 안에 돌아오면 오프라인으로 바꾸지 않는다', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { bob, dot, link } = await dmWithBob(browser);
  await expect(dot).toHaveAttribute('data-presence', 'online', { timeout: 5_000 });
  // 화면에서 점이 한 번이라도 사라지는지 기록한다
  await link.evaluate((el) => {
    const w = window as unknown as { __flicker: number };
    w.__flicker = 0;
    new MutationObserver(() => {
      if (!el.querySelector('[data-presence]')) w.__flicker++;
    }).observe(el, { childList: true, subtree: true, attributes: true });
  });
  // WebSocket만 끊고(재연결 로직은 그대로) 곧 다시 붙는다
  await bob.evaluate(() =>
    (window as unknown as { __weaveRealtime: { drop(): void } }).__weaveRealtime.drop(),
  );
  await expect(bob.getByRole('status').filter({ hasText: '연결 중' })).toHaveCount(0, {
    timeout: 15_000,
  });
  await expect(dot).toHaveAttribute('data-presence', 'online');
  expect(await link.evaluate(() => (window as any).__flicker)).toBe(0);
  // 창을 닫고 돌아오지 않으면 유예(30초) 뒤 오프라인
  await bob.context().close();
  await expect(dot).toHaveCount(0, { timeout: 45_000 });
});

// ───────────────────────────── PRES-02
test('PRES-02 입력창에 타이핑하면 다른 멤버의 입력창 아래에 "OOO님이 입력 중…"을 보여주고, 멈추면 5초 뒤 사라진다', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const pages = await Promise.all(
    ['alice', 'bob', 'carol', 'dave'].map((h) => loginAs(browser, h)),
  );
  const [alice, bob, carol, dave] = pages as [Page, Page, Page, Page];
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const ids = await userIds(api, wid, ['bob', 'carol', 'dave']);
  const c = await createChannel(api, wid, uniqueName('qa-typing'), ids);
  for (const p of pages) await openUrl(p, `/w/${wid}/c/${c.id}`, c.name);
  const typing = alice.getByText(/입력 중…$/);
  await composer(bob).click();
  await bob.keyboard.type('입력하는 중');
  await expect(typing).toHaveText('이민준님이 입력 중…', { timeout: 3_000 });
  await expect(typing).not.toBeAttached({ timeout: 8_000 }); // 멈추면 5초(+여유) 안에 사라진다
  // 두 명, 세 명
  await composer(bob).click();
  await bob.keyboard.type('a');
  await composer(carol).click();
  await carol.keyboard.type('b');
  await expect(typing).toHaveText(/^(이민준님과 박서연님|박서연님과 이민준님)이 입력 중…$/, {
    timeout: 3_000,
  });
  await composer(dave).click();
  await dave.keyboard.type('c');
  await expect(typing).toHaveText(/님 외 2명이 입력 중…$/, { timeout: 3_000 });
  // 입력 중 표시는 목록(본문)과 별개이고, 본인 화면에는 자기 이름이 나오지 않는다
  await expect(bob.getByText('이민준님이 입력 중…')).toHaveCount(0);
});

test('PRES-02 스레드 패널의 입력 중은 스레드 패널에 따로 보여준다', async ({ browser }) => {
  const [alice, bob] = await Promise.all([loginAs(browser, 'alice'), loginAs(browser, 'bob')]);
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  const c = await createChannel(api, wid, uniqueName('qa-typing-thr'), [bobId!]);
  const root = await api.send(wid, c.id, unique('스레드 루트'));
  for (const p of [alice, bob]) {
    await openUrl(p, `/w/${wid}/c/${c.id}`, c.name);
    const row = p.locator(`#msg-${root.id}`);
    await row.hover();
    await row.getByRole('button', { name: '스레드에 답장' }).click();
    await expect(threadPanel(p)).toBeVisible();
  }
  await threadPanel(bob).getByRole('textbox', { name: '스레드에 답글' }).click();
  await bob.keyboard.type('스레드에서 입력');
  await expect(threadPanel(alice).getByText('이민준님이 입력 중…')).toBeVisible({ timeout: 3_000 });
  // 본문 입력창 아래에는 나오지 않는다 (화면 전체에서 한 곳만)
  await expect(alice.getByText('이민준님이 입력 중…')).toHaveCount(1);
});

// ───────────────────────────── PRES-03
test('PRES-03 상태(이모지 + 100자 이내 문구 + 만료 시간)를 정하고 프리셋을 고를 수 있으며, 이름 옆(메시지 목록·사이드바 DM·멤버 목록)에 이모지가 보이고 마우스를 올리면 문구를 보여준다', async ({
  browser,
}) => {
  const { alice, bob, api, wid, link } = await dmWithBob(browser);
  const bobApi = apiOf(bob);
  try {
    await meMenu(bob).click();
    await bob.getByRole('menuitem', { name: '상태 설정' }).click();
    const dlg = bob.getByRole('dialog', { name: '상태 설정' });
    // 프리셋 5종
    const presets = dlg.getByRole('group', { name: '자주 쓰는 상태' }).getByRole('button');
    await expect(presets).toHaveCount(5);
    await expect(presets).toContainText([
      '회의 중',
      '이동 중',
      /병가|아파서 쉬는 중/,
      '휴가 중',
      /재택근무/,
    ]);
    // 만료 선택지
    const expires = dlg.getByRole('combobox', { name: '지우기' });
    const options = await expires.locator('option').allTextContents();
    expect(options).toEqual([
      '지우지 않음',
      '30분 뒤',
      '1시간 뒤',
      '4시간 뒤',
      '오늘이 지나면',
      '이번 주가 지나면',
      '직접 고르기',
    ]);
    await expect(dlg.getByRole('textbox', { name: '상태 문구' })).toHaveAttribute(
      'maxlength',
      '100',
    );
    await presets.filter({ hasText: '회의 중' }).click();
    await expect(presets.filter({ hasText: '회의 중' })).toHaveAttribute('aria-pressed', 'true');
    const text = `회의 중 ${Date.now().toString(36)}`;
    await dlg.getByRole('textbox', { name: '상태 문구' }).fill(text);
    await expires.selectOption({ label: '1시간 뒤' });
    await dlg.getByRole('button', { name: '저장' }).click();
    await expect(dlg).toHaveCount(0);
    const me = (await bobApi.call('GET', '/me')).body;
    expect(me.statusText).toBe(text);
    const left = new Date(me.statusExpiresAt).getTime() - Date.now();
    expect(left).toBeGreaterThan(59 * 60_000);
    expect(left).toBeLessThanOrEqual(60 * 60_000);
    // 사이드바 DM: 📅 (03 프리셋)
    const cal = '📅';
    await expect(link).toContainText(cal, { timeout: 3_000 });
    // 메시지 목록: 이름 옆 이모지, 마우스를 올리면 문구
    const c = await createChannel(bobApi, wid, uniqueName('qa-status'), [api.userId]);
    const m = await bobApi.send(wid, c.id, unique('상태 보이기'));
    await openUrl(alice, `/w/${wid}/c/${c.id}`, c.name);
    const emoji = alice.locator(`#msg-${m.id}`).getByTitle(text);
    await expect(emoji).toHaveText(cal);
    // 멤버 목록
    await alice.getByRole('button', { name: '채널 정보' }).click();
    const members = alice
      .getByRole('dialog', { name: '채널 정보' })
      .getByRole('list', { name: /^멤버/ });
    const row = members.getByRole('listitem').filter({ hasText: '이민준' });
    await expect(row).toContainText(cal);
    await expect(row.getByTitle(text)).toHaveText(cal); // 마우스를 올리면 문구
  } finally {
    await bobApi.call('DELETE', '/me/status');
  }
});

test('PRES-03 상태 지우기와 만료: 지난 시각은 거절하고, 만료되면 시스템이 자동으로 지운다(화면에서도 사라진다)', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { bob, link } = await dmWithBob(browser);
  const bobApi = apiOf(bob);
  expect(
    (
      await bobApi.call('PUT', '/me/status', {
        emoji: 'palm_tree',
        text: '지난 시각',
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      })
    ).status,
  ).toBe(400);
  // 곧 만료되는 상태
  const r = await bobApi.call('PUT', '/me/status', {
    emoji: 'palm_tree',
    text: '휴가 중',
    expiresAt: new Date(Date.now() + 5_000).toISOString(),
  });
  expect(r.status).toBe(200);
  await expect(link).toContainText('🌴', { timeout: 5_000 });
  // 정리 작업(cron)이 지우고 user.updated를 낸다 → 화면에서도 사라진다
  await expect(link).not.toContainText('🌴', { timeout: 130_000 });
  expect((await bobApi.call('GET', '/me')).body.statusEmoji).toBeNull();
});

// ───────────────────────────── PRES-04
test('PRES-04 이름·아바타를 누르면 프로필 카드(큰 아바타, 이름, 직함, 상태, 현지 시간과 시차, [메시지 보내기])가 뜬다', async ({
  browser,
}) => {
  const [alice, bobPage] = await Promise.all([loginAs(browser, 'alice'), loginAs(browser, 'bob')]);
  const api = apiOf(alice);
  const bob = apiOf(bobPage);
  const wid = api.ws('sae-a').id;
  const c = await createChannel(bob, wid, uniqueName('qa-profile'), [api.userId]);
  await bob.call('PATCH', '/me', { timezone: 'America/New_York' });
  try {
    const m = await bob.send(wid, c.id, unique('프로필 보기'));
    await openUrl(alice, `/w/${wid}/c/${c.id}`, c.name);
    await alice.locator(`#msg-${m.id}`).getByRole('button', { name: '이민준 프로필' }).click();
    const card = alice.getByRole('dialog', { name: '이민준 프로필' });
    await expect(card).toBeVisible();
    await expect(card).toContainText('이민준');
    await expect(card).toContainText('백엔드 개발자');
    await expect(card).toContainText(/접속 중|자리 비움/);
    // 서울(UTC+9) 기준 뉴욕(12월 UTC-5)은 14시간 늦다
    const ny = new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'America/New_York',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date());
    await expect(card).toContainText(`현지 시간 ${ny}`);
    await expect(card).toContainText('내 시간보다 14시간 늦음');
    const big = await card.evaluate((el) =>
      Math.max(
        ...[...el.querySelectorAll('*')]
          .map((e) => e.getBoundingClientRect().width)
          .filter((w) => w > 100 && w < 260),
      ),
    );
    expect(big).toBeGreaterThanOrEqual(150); // 큰 아바타(192)
    await card.getByRole('button', { name: '메시지 보내기' }).click();
    await expect(heading(alice, '이민준')).toBeVisible();
  } finally {
    await bob.call('PATCH', '/me', { timezone: 'Asia/Seoul' });
  }
});
