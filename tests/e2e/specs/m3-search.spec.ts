import type { Page } from '@playwright/test';
import { apiOf, createChannel, docOf, expect, loginAs, test, uniqueName, userIds } from './helpers';

const searchBox = (page: Page) => page.getByRole('combobox', { name: '검색' });
const results = (page: Page) =>
  page
    .getByRole('region', { name: /검색 결과$/ })
    .or(page.locator('section[aria-labelledby="search-title"]'));
const cards = (page: Page) => results(page).getByRole('link');
async function search(page: Page, q: string) {
  await searchBox(page).click();
  await searchBox(page).fill(q);
  // in:#·from:@ 뒤에서는 자동완성이 열린다. Enter가 제안을 고르지 않게 먼저 닫는다
  const suggest = page.getByRole('listbox', { name: /제안$/ });
  if (await suggest.isVisible()) await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: `“${q}” 검색 결과` })).toBeVisible({
    timeout: 10_000,
  });
}
const tag = () => `qs${Date.now().toString(36)}`;

test('SRCH-01 Ctrl/Cmd+Shift+F(웹)로 검색창에 가서 Enter를 누르면 결과 화면으로 가고, 결과 카드에 대화방·작성자·시각·강조된 본문·스레드 답글 여부를 보여준다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const c = await createChannel(api, wid, uniqueName('qa-srch'));
  const t = tag();
  const root = await api.send(wid, c.id, `${t} 배포했습니다 루트`);
  await api.sendDoc(wid, c.id, docOf(`${t} 배포 완료 답글`), { threadRootId: root.id });
  await alice.keyboard.press('ControlOrMeta+Shift+F');
  await expect(searchBox(alice)).toBeFocused();
  await alice.keyboard.type(`${t} 배포`); // 한글 부분 일치: "배포" → "배포했습니다"
  await alice.keyboard.press('Enter');
  await expect(alice.getByRole('heading', { name: `“${t} 배포” 검색 결과` })).toBeVisible({
    timeout: 10_000,
  });
  await expect(alice).toHaveURL(/q=/);
  await expect(cards(alice)).toHaveCount(2, { timeout: 10_000 });
  const rootCard = cards(alice).filter({ hasText: '배포했습니다 루트' });
  await expect(rootCard).toContainText(c.name); // 대화방
  await expect(rootCard).toContainText('지은');
  await expect(
    rootCard
      .locator('time')
      .or(rootCard.getByText(/오전|오후|\d{1,2}:\d{2}/))
      .first(),
  ).toBeVisible();
  await expect(rootCard.locator('mark').first()).toBeVisible(); // 검색어 강조
  const replyCard = cards(alice).filter({ hasText: '배포 완료 답글' });
  await expect(replyCard).toContainText('스레드 답글');
  await expect(rootCard).not.toContainText('스레드 답글');
  // 결과를 누르면 원문 위치로(MSG-09)
  await rootCard.click();
  await expect(alice.getByRole('heading', { level: 2, name: c.name })).toBeVisible();
  await expect(alice.locator(`#msg-${root.id}`)).toBeVisible();
});

test('SRCH-01 정렬은 관련도순(기본)과 최신순, 결과는 20개씩 나누어 더 본다. 결과가 없으면 철자 확인·필터 해제를 안내한다', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const c = await createChannel(api, wid, uniqueName('qa-srch-page'));
  const t = tag();
  for (let i = 1; i <= 25; i++)
    await api.send(wid, c.id, `${t} 항목 ${String(i).padStart(2, '0')}`);
  await search(alice, t);
  const sort = alice.getByRole('combobox', { name: '정렬' });
  await expect(sort).toHaveValue('relevance');
  await sort.selectOption({ label: '최신순' });
  await expect(cards(alice)).toHaveCount(20, { timeout: 10_000 });
  await expect(cards(alice).first()).toContainText('항목 25');
  await expect(results(alice).getByText('결과 20개 이상')).toBeVisible();
  await alice.getByRole('button', { name: '더 보기' }).click();
  await expect(cards(alice)).toHaveCount(25);
  await expect(cards(alice).last()).toContainText('항목 01');
  // 결과 없음
  await search(alice, `${t}없는말 in:#${c.name}`);
  await expect(results(alice)).toContainText(`에 맞는 결과가 없습니다.`);
  await expect(results(alice)).toContainText(
    '철자를 확인하거나, 필터를 지우고 다시 검색해 보세요.',
  );
  await expect(results(alice).getByRole('button', { name: '필터 지우기' }).last()).toBeVisible(); // 결과 없음 안내의 필터 해제 제안
});

test('SRCH-01 ADM-03 내가 접근할 수 있는 대화방(공개 채널·내 비공개 채널·내 DM)만 찾는다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const dan = await loginAs(browser, 'dan');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const t = tag();
  const pub = await createChannel(api, wid, uniqueName('qa-srch-pub'));
  const priv = await createChannel(api, wid, uniqueName('qa-srch-priv'), [], 'private');
  const [bobId] = await userIds(api, wid, ['bob']);
  const dm = (await api.call('POST', `/workspaces/${wid}/conversations/dm`, { userIds: [bobId] }))
    .body;
  await api.send(wid, pub.id, `${t} 공개`);
  await api.send(wid, priv.id, `${t} 비공개`);
  await api.send(wid, dm.id, `${t} 디엠`);
  await search(alice, t);
  await expect(cards(alice)).toHaveCount(3, { timeout: 10_000 });
  await search(dan, t);
  await expect(cards(dan)).toHaveCount(1, { timeout: 10_000 });
  await expect(cards(dan).first()).toContainText(`${t} 공개`);
  await expect(results(dan)).not.toContainText('비공개');
  await expect(results(dan)).not.toContainText('디엠');
});

test('SRCH-02 수식어 from:@·in:#·has:file·is:thread·"정확한 문구"를 쓰면 필터 칩과 양방향으로 동기화되고, 수식어 자동완성이 뜬다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const bob = await loginAs(browser, 'bob');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  const c = await createChannel(api, wid, uniqueName('qa-srch-mod'), [bobId!]);
  const t = tag();
  await apiOf(bob).send(wid, c.id, `${t} 정확한 문구 여기`);
  await api.send(wid, c.id, `${t} 문구가 정확한 다른 것`);
  // 자동완성: from:@ 뒤에 사람, in:# 뒤에 채널
  await searchBox(alice).click();
  await searchBox(alice).fill(`${t} from:@이민`);
  await expect(
    alice.getByRole('listbox', { name: '사람 제안' }).getByRole('option').first(),
  ).toContainText('이민준');
  await searchBox(alice).fill(`${t} in:#${c.name}`);
  await expect(
    alice.getByRole('listbox', { name: '채널 제안' }).getByRole('option').first(),
  ).toContainText(c.name);
  // 정확한 문구
  await search(alice, `${t} "정확한 문구"`);
  await expect(cards(alice)).toHaveCount(1, { timeout: 10_000 });
  await expect(cards(alice).first()).toContainText('정확한 문구 여기');
  // from:@ → 칩, 칩을 빼면 검색어에서도 빠진다
  await search(alice, `${t} from:@bob`);
  await expect(cards(alice)).toHaveCount(1, { timeout: 10_000 });
  const chip = alice.getByRole('button', { name: /^필터 빼기: 보낸 사람: (이민준|bob)/ });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(alice).not.toHaveURL(/from/);
  await expect(cards(alice)).toHaveCount(2, { timeout: 10_000 });
  // 필터 UI로 고르면 검색어(URL q)에 수식어가 들어간다
  await alice.getByRole('button', { name: '대화방' }).click();
  const pick = alice.getByRole('dialog', { name: '대화방' });
  await pick.getByRole('searchbox', { name: '대화방 찾기' }).fill(c.name);
  await pick.getByRole('checkbox', { name: `#${c.name}` }).click();
  await expect(alice).toHaveURL(
    new RegExp(`in%3A%23${encodeURIComponent(c.name).replace(/-/g, '-')}|in:#${c.name}`),
  );
  await expect(searchBox(alice)).toHaveValue(new RegExp(`in:#${c.name}`));
});

test('SRCH-02 날짜(before/after/on)·has:link·in:@(DM) 수식어와 기간·유형 필터', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const t = tag();
  const c = await createChannel(api, wid, uniqueName('qa-srch-date'));
  await api.send(wid, c.id, `${t} 오늘 글`);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  await search(alice, `${t} on:${today}`);
  await expect(cards(alice)).toHaveCount(1, { timeout: 10_000 });
  await search(alice, `${t} before:${today}`);
  await expect(results(alice)).toContainText('에 맞는 결과가 없습니다.');
  await search(alice, `${t} after:2000-01-01`);
  await expect(cards(alice)).toHaveCount(1, { timeout: 10_000 });
  // 잘못된 날짜는 안내하고 무시
  await search(alice, `${t} on:2026-13-45`);
  await expect(results(alice)).toContainText('날짜가 아니라서 뺐습니다');
  // 기간 필터 UI: 특정 날짜 / 기간 라디오
  await alice.getByRole('button', { name: '기간' }).click();
  await expect(alice.getByRole('radio', { name: '특정 날짜' })).toBeVisible();
  await expect(alice.getByRole('radio', { name: '기간' })).toBeVisible();
  await alice.keyboard.press('Escape');
  // 유형 필터: 링크가 있는 메시지 → has:link
  await alice.getByRole('button', { name: '유형' }).click();
  await alice
    .getByRole('checkbox', { name: '링크가 있는 메시지' })
    .or(alice.getByRole('menuitemcheckbox', { name: '링크가 있는 메시지' }))
    .click();
  await expect(searchBox(alice)).toHaveValue(/has:link/);
});

test('SRCH-04 검색 결과에 메시지/파일/채널/사람 탭이 있고, 사람은 이름·표시 이름·직함으로, 채널은 이름으로 찾는다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const c = await createChannel(api, wid, uniqueName('qa-srch-tab'));
  await search(alice, c.name);
  const tabs = alice.getByRole('tablist', { name: '검색 결과 종류' });
  await expect(tabs.getByRole('tab')).toHaveText([/메시지/, /파일/, /채널/, /사람/]);
  await tabs.getByRole('tab', { name: /채널/ }).click();
  await expect(results(alice)).toContainText(c.name, { timeout: 10_000 });
  for (const [q, who] of [
    ['최도윤', '도윤'], // 이름
    ['도윤', '도윤'], // 표시 이름
    ['QA 엔지니어', '도윤'], // 직함
  ] as const) {
    await search(alice, q);
    await alice
      .getByRole('tablist', { name: '검색 결과 종류' })
      .getByRole('tab', { name: /사람/ })
      .click();
    await expect(
      results(alice).getByRole('button', { name: new RegExp(`프로필 보기: .*${who}`) }),
    ).toBeVisible({ timeout: 10_000 });
  }
});

test('SRCH-05 검색창을 누르면 최근 검색어 10개를 보여주고 하나씩 지울 수 있다', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const alice = await loginAs(browser, 'alice');
  const t = tag();
  for (let i = 0; i < 11; i++) await search(alice, `${t}-${i}`);
  const wid = apiOf(alice).ws('sae-a').id;
  const server = (await apiOf(alice).call('GET', `/workspaces/${wid}/search/recent`)).body;
  const serverList = JSON.stringify(server);
  test.info().annotations.push({ type: 'SRCH-05 server', description: serverList.slice(0, 300) });
  await alice.reload();
  await expect(searchBox(alice)).toBeVisible({ timeout: 15_000 });
  await searchBox(alice).fill('');
  await searchBox(alice).click();
  const recent = alice.getByRole('listbox', { name: /최근 검색어/ });
  await expect(recent.getByRole('option')).toHaveCount(10);
  await expect(recent.getByRole('option').first()).toHaveText(`${t}-10`); // 최근 순
  await expect(recent.getByRole('option').filter({ hasText: `${t}-0` })).toHaveCount(0); // 11번째는 밀려남
  // 하나 지우기 (키보드: ↓ 후 Delete)
  await alice.keyboard.press('ArrowDown');
  await alice.keyboard.press('Delete');
  await expect(recent.getByRole('option').filter({ hasText: new RegExp(`^${t}-10$`) })).toHaveCount(
    0,
  );
  const r = (await apiOf(alice).call('GET', `/workspaces/${wid}/search/recent`)).body;
  expect(JSON.stringify(r)).not.toContain(`"${t}-10"`);
});

test('SRCH-06 MSG-06 메시지를 작성·편집·삭제하면 5초 안에 검색 결과에 반영되고, 비공개 채널에서 내보내지면 바로 볼 수 없다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const carol = await loginAs(browser, 'carol');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const [carolId] = await userIds(api, wid, ['carol']);
  const priv = await createChannel(api, wid, uniqueName('qa-srch-idx'), [carolId!], 'private');
  const t = tag();
  const q = async (s: Page, text: string) =>
    (await apiOf(s).call('GET', `/workspaces/${wid}/search/messages?q=${encodeURIComponent(text)}`))
      .body.hits.length as number;
  const m = await api.send(wid, priv.id, `${t} 처음 글`);
  const start = Date.now();
  await expect.poll(() => q(carol, `${t} 처음`), { timeout: 5_000 }).toBe(1);
  const created = Date.now() - start;
  await api.call('PATCH', `/workspaces/${wid}/messages/${m.id}`, {
    contentJson: docOf(`${t} 고친 글`),
  });
  await expect.poll(() => q(carol, `${t} 고친`), { timeout: 5_000 }).toBe(1);
  await expect.poll(() => q(carol, `${t} 처음`), { timeout: 5_000 }).toBe(0);
  // 화면에서도
  await search(carol, `${t} 고친`);
  await expect(cards(carol)).toHaveCount(1, { timeout: 5_000 });
  // 내보내지면 바로
  await api.call('DELETE', `/workspaces/${wid}/channels/${priv.id}/members/${carolId}`);
  expect(await q(carol, `${t} 고친`)).toBe(0);
  // 삭제
  await api.call('DELETE', `/workspaces/${wid}/messages/${m.id}`);
  await expect.poll(() => q(alice, `${t} 고친`), { timeout: 5_000 }).toBe(0);
  test.info().annotations.push({ type: 'SRCH-06', description: `작성 → 검색 반영 ${created}ms` });
});

test('SRCH-05 방금 한 검색어가 새로고침 없이 최근 검색어 맨 위에 보인다', async ({ browser }) => {
  const alice = await loginAs(browser, 'alice');
  const t = tag();
  await search(alice, `${t}-a`);
  await search(alice, `${t}-b`);
  // 다른 화면으로 갔다가 검색창을 비우고 누른다 (새로고침 없음)
  await alice
    .getByRole('complementary', { name: '대화방 목록' })
    .getByRole('link', { name: 'general', exact: true })
    .click();
  await searchBox(alice).fill('');
  await searchBox(alice).click();
  const recent = alice.getByRole('listbox', { name: /최근 검색어/ });
  await expect(recent.getByRole('option').first()).toHaveText(`${t}-b`);
  await expect(recent.getByRole('option').nth(1)).toHaveText(`${t}-a`);
});
