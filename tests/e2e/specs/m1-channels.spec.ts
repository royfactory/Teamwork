import { type Locator, type Page } from '@playwright/test';
import {
  apiLogin,
  apiOf,
  createChannel,
  expect,
  loginAs,
  messageLog,
  messageRow,
  openChannel,
  sidebar,
  sidebarLink,
  sql,
  test,
  unique,
  uniqueName,
  userIds,
} from './helpers';

const heading = (page: Page, name: string | RegExp) =>
  page.getByRole('heading', { level: 2, name });
const fontWeight = (l: Locator) => l.evaluate((el) => getComputedStyle(el).fontWeight);
const color = (l: Locator) => l.evaluate((el) => getComputedStyle(el).color);

async function gotoChannel(page: Page, wid: string, cid: string, name: string | RegExp) {
  await page.goto(`/w/${wid}/c/${cid}`);
  await expect(heading(page, name)).toBeVisible();
}

// ───────────────────────────── CH-01
test('CH-01 만든 사람은 자동으로 채널에 들어가고, 만든 직후 멤버 추가 단계에서 고른 사람이 들어온다', async ({
  browser,
}) => {
  const [alice, bob] = await Promise.all([loginAs(browser, 'alice'), loginAs(browser, 'bob')]);
  const name = uniqueName('qa-add');
  await alice.getByRole('button', { name: '채널 만들기' }).click();
  const create = alice.getByRole('dialog', { name: '채널 만들기' });
  await create.getByLabel('이름').fill(name);
  await create.getByRole('button', { name: '만들기' }).click();
  // 만든 사람은 바로 채널에 들어가 있다(채널이 열리고 사이드바에 생기고, 작성기가 있다)
  await expect(heading(alice, name)).toBeVisible();
  const step = alice.getByRole('dialog', { name: `#${name}에 멤버 추가` });
  await expect(step).toBeVisible();
  await expect(step.getByRole('button', { name: '건너뛰기' })).toBeVisible();
  await expect(step.getByRole('button', { name: '0명 추가' })).toBeDisabled();
  await step.getByRole('textbox', { name: '이름으로 찾기' }).fill('이민준');
  await step.getByRole('option', { name: /이민준/ }).click();
  await step.getByRole('button', { name: '1명 추가' }).click();
  await expect(step).toHaveCount(0);
  await expect(sidebarLink(alice, name)).toBeVisible();
  await expect(alice.getByText('멤버 2명')).toBeVisible();
  // 추가된 사람의 사이드바에도 실시간으로 생긴다
  await expect(sidebarLink(bob, name)).toBeVisible({ timeout: 3_000 });
});

// ───────────────────────────── CH-02
test('CH-02 관리자는 공개 채널을 비공개로 바꿀 수 있고, 비공개 채널은 공개로 바꿀 수 없다', async ({
  browser,
}) => {
  const [bob, carol] = await Promise.all([loginAs(browser, 'bob'), loginAs(browser, 'carol')]);
  const capi = apiOf(carol);
  const wid = capi.ws('sae-a').id;
  const [bobId] = await userIds(capi, wid, ['bob']);
  const c = await createChannel(capi, wid, uniqueName('qa-private'), [bobId!]);
  // 만든 사람이어도 관리자가 아니면 전환 버튼이 없다
  await gotoChannel(carol, wid, c.id, c.name);
  await carol.getByRole('button', { name: '채널 정보' }).click();
  await expect(carol.getByRole('dialog', { name: '채널 정보' })).toBeVisible();
  await expect(carol.getByRole('button', { name: '비공개로 전환' })).toHaveCount(0);

  await gotoChannel(bob, wid, c.id, c.name);
  await bob.getByRole('button', { name: '채널 정보' }).click();
  const info = bob.getByRole('dialog', { name: '채널 정보' });
  await info.getByRole('button', { name: '비공개로 전환' }).click();
  const confirm = bob.getByRole('dialog', { name: `#${c.name}을(를) 비공개 채널로 바꿀까요?` });
  await expect(confirm).toContainText('비공개 채널은 다시 공개로 바꿀 수 없습니다.');
  await confirm.getByRole('button', { name: '비공개로 전환' }).click();
  await expect(
    bob.getByRole('status').filter({ hasText: '비공개 채널로 바꿨습니다' }),
  ).toBeVisible();
  // 시스템 메시지가 남고, 비공개 채널에는 공개로 되돌리는 버튼이 없다
  await expect(messageLog(bob).getByText('이 채널을 비공개로 전환했습니다')).toBeVisible();
  await expect(bob.getByRole('button', { name: '비공개로 전환' })).toHaveCount(0);
  await expect(bob.getByRole('button', { name: /공개로 (전환|바꾸기)/ })).toHaveCount(0);
  // 비멤버(dan)에게는 채널 브라우저에서 사라지고, 주소로 열어도 볼 수 없다
  const dan = await loginAs(browser, 'dan');
  await dan.getByRole('button', { name: '채널 둘러보기' }).click();
  const browse = dan.getByRole('dialog', { name: '채널 둘러보기' });
  await expect(browse.getByRole('listitem').first()).toBeVisible();
  await expect(browse.getByText(c.name, { exact: true })).toHaveCount(0);
  await dan.goto(`/w/${wid}/c/${c.id}`);
  await expect(dan.getByText('대화방을 찾을 수 없거나 접근 권한이 없습니다.')).toBeVisible();
});

// ───────────────────────────── CH-03
test('CH-03 채널 브라우저 정렬: 이름순(기본), 멤버 수순, 최근 생성순', async ({ browser }) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const newest = await createChannel(api, wid, uniqueName('qa-sort'));
  await alice.getByRole('button', { name: '채널 둘러보기' }).click();
  const browse = alice.getByRole('dialog', { name: '채널 둘러보기' });
  const sort = browse.getByRole('combobox', { name: '정렬' });
  const rows = browse.getByRole('listitem');
  const counts = async () =>
    Promise.all(
      (await rows.allTextContents()).map((t) => Number(/멤버 (\d+)명/.exec(t)?.[1] ?? NaN)),
    );
  await expect(sort).toHaveValue('name');
  await expect(rows.first()).toBeVisible();
  const byName = await rows.evaluateAll((els) =>
    els.map((e) => e.querySelector('p')!.textContent!.trim()),
  );
  // 화면 순서 = 서버 정렬(이름 오름차순) 결과
  const apiByName = (await api.call('GET', `/workspaces/${wid}/channels?sort=name`)).body.map(
    (c: { name: string }) => c.name,
  );
  expect(byName).toEqual(apiByName);
  const ascii = byName.filter((n) => /^[a-z0-9]/.test(n)).map((n) => n[0]!);
  expect(ascii).toEqual([...ascii].sort());

  await sort.selectOption({ label: '멤버 수순' });
  // 멤버가 가장 많은 채널이 맨 위 (#general 30명 이상이 먼저)
  await expect(rows.first()).toContainText(/멤버 (3\d|[4-9]\d|\d{3,})명/);
  const c2 = await counts();
  expect(c2.every((n, i) => i === 0 || c2[i - 1]! >= n)).toBe(true);

  await sort.selectOption({ label: '최근 생성순' });
  await expect(rows.first()).toContainText(newest.name);
});

// ───────────────────────────── CH-04
test('CH-04 참여·나감·추가·내보냄은 시스템 메시지로 남고, 연속된 참여는 한 줄로 묶는다 · MSG-08 시스템 메시지는 다른 스타일', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const c = await createChannel(api, wid, uniqueName('qa-sys'));
  await api.send(wid, c.id, unique('일반 메시지'));
  await gotoChannel(alice, wid, c.id, c.name);
  const log = messageLog(alice);
  // carol·dave·erin·frank가 차례로 스스로 참여 → 한 줄
  for (const h of ['carol', 'dave', 'erin', 'frank']) {
    const ctx = await browser.newContext();
    try {
      const u = await apiLogin(ctx.request, h);
      expect((await u.call('POST', `/workspaces/${wid}/channels/${c.id}/join`)).status).toBe(200);
    } finally {
      await ctx.close();
    }
  }
  await expect(log.getByText('박서연님 외 3명이 참여했습니다')).toBeVisible({ timeout: 3_000 });
  // 만든 사람(김지은) 참여 줄 + 일반 메시지 뒤의 묶인 줄 하나. 네 명이 따로 나오지 않는다
  await expect(log.getByText(/참여했습니다/)).toHaveCount(2);
  // 추가(누군가 넣어 줌)도 참여로 이어 붙는다
  const [graceId, erinId, daveId] = await userIds(api, wid, ['grace', 'erin', 'dave']);
  await api.call('POST', `/workspaces/${wid}/channels/${c.id}/members`, { userIds: [graceId] });
  await expect(log.getByText('박서연님 외 4명이 참여했습니다')).toBeVisible({ timeout: 3_000 });
  // 내보냄
  await api.call('DELETE', `/workspaces/${wid}/channels/${c.id}/members/${erinId}`);
  await expect(log.getByText(/님이 나갔습니다/)).toHaveCount(1, { timeout: 3_000 });
  // 스스로 나감 (dave)
  const ctx = await browser.newContext();
  const dave = await apiLogin(ctx.request, 'dave');
  await dave.call('DELETE', `/workspaces/${wid}/channels/${c.id}/members/${daveId}`);
  await ctx.close();
  await expect(log.getByText('도윤님이 나갔습니다')).toBeVisible({ timeout: 3_000 });
  await expect(log.getByText(/님이 나갔습니다/)).toHaveCount(2);

  // MSG-08 시스템 메시지는 일반 메시지와 다른 스타일(기울임·흐린 색, 작성자·툴바 없음)
  const sys = log.getByText('박서연님 외 4명이 참여했습니다');
  const normal = log.getByText(/^일반 메시지/);
  expect(await sys.evaluate((el) => getComputedStyle(el).fontStyle)).toBe('italic');
  expect(await normal.evaluate((el) => getComputedStyle(el).fontStyle)).toBe('normal');
  expect(await color(sys)).not.toBe(await color(normal));
  const sysRow = log.locator('[data-seq]', { hasText: '박서연님 외 4명이 참여했습니다' });
  await sysRow.hover();
  await expect(sysRow.getByRole('toolbar', { name: '메시지 작업' })).toHaveCount(0);
  await expect(sysRow.getByText('김지은')).toHaveCount(0);
});

test('CH-04 채널 상세 패널에서 멤버 목록을 보고 이름·직함으로 검색한다', async ({ browser }) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const ids = await userIds(api, wid, ['bob', 'carol', 'dave']);
  const c = await createChannel(api, wid, uniqueName('qa-members'), ids);
  await gotoChannel(alice, wid, c.id, c.name);
  await alice.getByRole('button', { name: '채널 정보' }).click();
  const info = alice.getByRole('dialog', { name: '채널 정보' });
  const members = info.getByRole('list', { name: '멤버 (4)' });
  await expect(members.getByRole('listitem')).toHaveCount(4);
  const search = info.getByRole('searchbox', { name: '멤버 검색' });
  await search.fill('서연');
  await expect(members.getByRole('listitem')).toHaveCount(1);
  await expect(members).toContainText('박서연');
  await search.fill('QA 엔지니어'); // 직함
  await expect(members.getByRole('listitem')).toHaveCount(1);
  await expect(members).toContainText('도윤');
  await search.fill('없는사람');
  await expect(members.getByRole('listitem')).toHaveCount(0);
  await expect(info.getByText('찾는 멤버가 없습니다.')).toBeVisible();
  await search.fill('');
  await expect(members.getByRole('listitem')).toHaveCount(4);
});

// ───────────────────────────── CH-07
test('CH-07 DM에 사람을 추가하면 새 그룹 DM이 만들어지고, 기존 기록은 옮겨지지 않는다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  const dm = (await api.call('POST', `/workspaces/${wid}/conversations/dm`, { userIds: [bobId] }))
    .body;
  const old = unique('기존 DM 기록');
  await api.send(wid, dm.id, old);
  await gotoChannel(alice, wid, dm.id, '이민준');
  await expect(messageLog(alice).getByText(old)).toBeVisible();
  await alice.getByRole('button', { name: '대화방 메뉴' }).click();
  // CH-07 그룹 DM → 비공개 채널 전환은 Phase 2: 메뉴에 없다
  await expect(alice.getByRole('menuitem')).toHaveText(['음소거', '사람 추가']);
  await alice.getByRole('menuitem', { name: '사람 추가' }).click();
  const add = alice.getByRole('dialog', { name: '대화에 사람 추가' });
  await expect(add).toContainText('지금까지의 대화 기록은 새 대화로 옮겨지지 않습니다.');
  await add.getByRole('textbox', { name: '추가할 사람 찾기' }).fill('박서연');
  await add.getByRole('option', { name: /박서연/ }).click();
  await add.getByRole('button', { name: '새 그룹 DM 열기' }).click();
  await expect(heading(alice, /이민준.*박서연|박서연.*이민준/)).toBeVisible();
  expect(alice.url()).not.toContain(dm.id);
  await expect(messageLog(alice)).toBeVisible();
  await expect(messageLog(alice).getByText(old)).toHaveCount(0);
  // 기존 1:1 DM과 기록은 그대로 있다
  await gotoChannel(alice, wid, dm.id, '이민준');
  await expect(messageLog(alice).getByText(old)).toBeVisible();
});

test('CH-07 그룹 DM은 나를 포함해 최대 9명이다 (사람 추가에서 10명이 되면 막는다)', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const seven = await userIds(api, wid, [
    'bob',
    'carol',
    'dave',
    'erin',
    'frank',
    'grace',
    'henry',
  ]);
  const g = (await api.call('POST', `/workspaces/${wid}/conversations/dm`, { userIds: seven }))
    .body;
  expect(g.type).toBe('group_dm');
  await alice.goto(`/w/${wid}/c/${g.id}`);
  // 대화방 화면이 다 그려진 뒤(제목·작성기) 메뉴를 연다. 다른 테스트와 같은 준비 조건
  await expect(alice.getByRole('heading', { level: 2, name: /이민준/ })).toBeVisible({
    timeout: 15_000,
  });
  await expect(alice.getByRole('textbox', { name: '메시지 입력' })).toBeVisible();
  await alice.getByRole('button', { name: '대화방 메뉴' }).click();
  await expect(alice.getByRole('menu')).toBeVisible();
  await alice.getByRole('menuitem', { name: '사람 추가' }).click();
  const add = alice.getByRole('dialog', { name: '대화에 사람 추가' });
  const search = add.getByRole('textbox', { name: '추가할 사람 찾기' });
  await search.fill('장예린');
  await add.getByRole('option').first().click();
  await expect(add.getByRole('button', { name: '새 그룹 DM 열기' })).toBeEnabled(); // 9명
  await search.fill('임준서');
  await add.getByRole('option').first().click();
  await expect(add.getByRole('alert')).toHaveText('그룹 DM은 나를 포함해 최대 9명입니다.'); // 10명
  await expect(add.getByRole('button', { name: '새 그룹 DM 열기' })).toBeDisabled();
  // 서버도 10명은 거절한다
  const ten = await userIds(api, wid, [
    'bob',
    'carol',
    'dave',
    'erin',
    'frank',
    'grace',
    'henry',
    'iris',
    'jack',
  ]);
  expect(
    (await api.call('POST', `/workspaces/${wid}/conversations/dm`, { userIds: ten })).status,
  ).toBe(400);
});

// ───────────────────────────── CH-08
test('CH-08 사이드바 섹션(채널 / 다이렉트 메시지)은 접을 수 있고, 새로고침해도 접힌 상태를 기억한다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const channels = sidebar(alice).getByRole('button', { name: '채널', exact: true });
  const dms = sidebar(alice).getByRole('button', { name: '다이렉트 메시지', exact: true });
  await expect(channels).toHaveAttribute('aria-expanded', 'true');
  await expect(sidebarLink(alice, 'random')).toBeVisible();
  await channels.click();
  await expect(channels).toHaveAttribute('aria-expanded', 'false');
  await expect(sidebarLink(alice, 'random')).toHaveCount(0);
  await expect(sidebarLink(alice, 'general')).toBeVisible(); // 지금 보고 있는 대화방은 남는다
  const dmRegion = sidebar(alice).getByRole('region', { name: '다이렉트 메시지' });
  const dmCount = await dmRegion.getByRole('link').count();
  expect(dmCount).toBeGreaterThan(0);
  await dms.click();
  await expect(dms).toHaveAttribute('aria-expanded', 'false');
  await expect(dmRegion.getByRole('link')).toHaveCount(0);
  await alice.reload();
  await expect(channels).toHaveAttribute('aria-expanded', 'false');
  await expect(dms).toHaveAttribute('aria-expanded', 'false');
  await channels.click();
  await dms.click();
  await expect(sidebarLink(alice, 'random')).toBeVisible();
  await expect(dmRegion.getByRole('link')).toHaveCount(dmCount);
});

test('CH-08 정렬은 알파벳순(기본값)과 최근 활동순 중에서 고른다', async ({ browser }) => {
  const alice = await loginAs(browser, 'alice');
  const bob = apiOf(await loginAs(browser, 'bob'));
  const wid = bob.ws('sae-a').id;
  const channelLinks = sidebar(alice).getByRole('region', { name: '채널' }).getByRole('link');
  await sidebar(alice).getByRole('button', { name: '사이드바 정렬' }).click();
  await expect(alice.getByRole('menuitemcheckbox', { name: '알파벳순' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await alice.keyboard.press('Escape');
  const alpha = await channelLinks.allTextContents();
  expect(alpha).toEqual([...alpha].sort((a, b) => a.localeCompare(b, 'ko')));
  // 최근 활동순: 방금 메시지가 온 #품질이 맨 위
  await bob.send(wid, (await bob.channelByName(wid, '품질')).id, unique('최근 활동'));
  await sidebar(alice).getByRole('button', { name: '사이드바 정렬' }).click();
  await alice.getByRole('menuitemcheckbox', { name: '최근 활동순' }).click();
  await expect(channelLinks.first()).toHaveAccessibleName(/^품질/);
  await bob.send(wid, (await bob.channelByName(wid, 'random')).id, unique('최근 활동'));
  await expect(channelLinks.first()).toHaveAccessibleName(/^random/, { timeout: 3_000 });
  await alice.reload();
  await expect(channelLinks.first()).toHaveAccessibleName(/^random/);
  await apiOf(alice).readAll();
});

test('CH-08 안 읽은 메시지가 있는 대화방은 굵게 표시한다 (색만이 아니라 굵기로)', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const bob = apiOf(await loginAs(browser, 'bob'));
  const wid = bob.ws('sae-a').id;
  const link = sidebarLink(alice, '품질');
  await expect(link).toHaveAttribute('data-unread', 'false');
  const before = Number(await fontWeight(link));
  await bob.send(wid, (await bob.channelByName(wid, '품질')).id, unique('굵게'));
  await expect(link).toHaveAttribute('data-unread', 'true', { timeout: 3_000 });
  expect(Number(await fontWeight(link))).toBeGreaterThanOrEqual(700);
  expect(before).toBeLessThan(700);
  await apiOf(alice).readAll();
});

test('CH-08 음소거한 대화방은 흐리게 표시하고, 안 읽음이어도 굵게 표시하지 않는다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const bob = apiOf(await loginAs(browser, 'bob'));
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  const c = await createChannel(api, wid, uniqueName('qa-mute'), [bobId!]);
  await gotoChannel(alice, wid, c.id, c.name);
  await alice.getByRole('button', { name: '대화방 메뉴' }).click();
  await alice.getByRole('menuitem', { name: '음소거' }).click();
  const link = sidebar(alice).getByRole('link', { name: new RegExp(`^${c.name}`) });
  await expect(link).toHaveAccessibleName(`${c.name} 음소거됨`);
  await openChannel(alice, 'general');
  const plain = sidebarLink(alice, 'random');
  expect(await color(link)).not.toBe(await color(plain)); // 흐리게
  await bob.send(wid, c.id, unique('음소거 중'));
  // 안 읽음이 생겨도(레일 기준 서버 값으로 확인) 굵게 바뀌지 않는다
  await expect.poll(async () => (await api.channelByName(wid, c.name)).hasUnread).toBe(true);
  await expect(link).toHaveAttribute('data-unread', 'false');
  expect(Number(await fontWeight(link))).toBeLessThan(700);
  // 채널 정보의 스위치로 음소거를 끈다
  await gotoChannel(alice, wid, c.id, c.name);
  await alice.getByRole('button', { name: '채널 정보' }).click();
  const sw = alice
    .getByRole('dialog', { name: '채널 정보' })
    .getByRole('switch', { name: '채널 음소거' });
  await expect(sw).toBeChecked();
  await sw.click();
  await expect(sw).not.toBeChecked();
  await alice.keyboard.press('Escape');
  await expect(link).toHaveAccessibleName(c.name);
});

test('CH-08 음소거한 대화방도 멘션이 있으면 굵게 표시하고 멘션 뱃지를 보여준다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const bob = apiOf(await loginAs(browser, 'bob'));
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  const c = await createChannel(api, wid, uniqueName('qa-mute-mention'), [bobId!]);
  await api.call('PATCH', `/workspaces/${wid}/channels/${c.id}/me`, { muted: true });
  const m = await bob.send(wid, c.id, unique('멘션'));
  sql(
    `INSERT INTO mention_inbox (user_id, message_id, workspace_id, channel_id, seq) VALUES ('${api.userId}', '${m.id}', '${wid}', '${c.id}', ${m.seq})`,
  );
  await alice.reload();
  const link = sidebar(alice).getByRole('link', { name: new RegExp(`^${c.name}`) });
  await expect(link).toHaveAccessibleName(/멘션 1개/);
  // 03 CH-08: "멘션이 아니면 굵게 표시하지 않는다" → 멘션이 있으면 굵게
  expect(Number(await fontWeight(link))).toBeGreaterThanOrEqual(700);
  await api.readAll();
});

// ───────────────────────────── MSG-08 툴바
test('MSG-08 메시지에 마우스를 올리면 툴바가 나오고, 편집/삭제는 권한이 있을 때만 보인다 (리액션·스레드 답장 포함)', async ({
  browser,
}) => {
  const [alice, bob, carol] = await Promise.all([
    loginAs(browser, 'alice'),
    loginAs(browser, 'bob'),
    loginAs(browser, 'carol'),
  ]);
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const ids = await userIds(api, wid, ['bob', 'carol']);
  const c = await createChannel(api, wid, uniqueName('qa-toolbar'), ids);
  const text = unique('툴바 확인');
  await api.send(wid, c.id, text);
  const names = async (page: Page) => {
    await gotoChannel(page, wid, c.id, c.name);
    const row = messageRow(page, text);
    const bar = row.getByRole('toolbar', { name: '메시지 작업' });
    await expect(bar).toBeHidden();
    await row.hover();
    await expect(bar).toBeVisible();
    return bar
      .getByRole('button')
      .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  };
  // MSG-08 리액션(자주 쓰는 3개 + 선택기), 스레드 답장, 링크 복사, 편집/삭제(권한이 있을 때), 더보기
  const common = [
    ':thumbsup:(으)로 반응',
    ':white_check_mark:(으)로 반응',
    ':eyes:(으)로 반응',
    '리액션 추가',
    '스레드에 답장',
    '링크 복사',
  ];
  expect(await names(alice)).toEqual([...common, '편집', '삭제', '더보기']); // 내 메시지
  expect(await names(bob)).toEqual([...common, '삭제', '더보기']); // 관리자: 남의 메시지 삭제 가능
  expect(await names(carol)).toEqual([...common, '더보기']); // 일반 멤버
});
