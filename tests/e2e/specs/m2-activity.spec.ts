import type { Page } from '@playwright/test';
import {
  apiOf,
  createChannel,
  docOf,
  expect,
  loginAs,
  mentionUser,
  sidebar,
  test,
  uniqueName,
} from './helpers';

const heading = (page: Page, name: string | RegExp) =>
  page.getByRole('heading', { level: 2, name });
const activityRegion = (page: Page) => page.getByRole('region', { name: 'Activity' });

// ───────────────────────────── NOTI-02 Activity
test('NOTI-02 Activity에 멘션·@channel·내 메시지 리액션·팔로우한 스레드 답글을 최신순으로 모으고, 필터(전체/멘션/리액션/스레드)로 나눈다', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const [carolPage, bobPage] = [await loginAs(browser, 'carol'), await loginAs(browser, 'bob')];
  const carol = apiOf(carolPage);
  const bob = apiOf(bobPage);
  const wid = bob.ws('sae-a').id;
  const c = await createChannel(bob, wid, uniqueName('qa-activity'), [carol.userId]);
  const tag = Date.now().toString(36);
  const mine = await carol.send(wid, c.id, `carol 글 ${tag}`);
  await bob.sendDoc(wid, c.id, docOf(mentionUser(carol.userId), ` 멘션 ${tag}`));
  await bob.sendDoc(
    wid,
    c.id,
    docOf({ type: 'mention', attrs: { kind: 'channel' } }, ` 전체 ${tag}`),
  );
  await bob.call('PUT', `/workspaces/${wid}/messages/${mine.id}/reactions/tada`);
  await bob.sendDoc(wid, c.id, docOf(`스레드 답글 ${tag}`), { threadRootId: mine.id });
  // Worker가 비동기로 기록한다
  await expect
    .poll(
      async () =>
        (
          (await carol.call('GET', `/workspaces/${wid}/activity?limit=20`)).body.items as Array<{
            message: { contentText: string };
          }>
        ).filter((x) => x.message.contentText.includes(tag)).length,
    )
    .toBe(4);
  await sidebar(carolPage)
    .getByRole('link', { name: /^Activity/ })
    .click();
  const region = activityRegion(carolPage);
  const items = region.getByRole('button').filter({ hasText: tag });
  // 최신순: 스레드 답글 → 리액션 → @channel → 멘션
  await expect(items).toHaveCount(4);
  await expect(items.nth(0)).toContainText('님이 스레드에 답글을 남겼습니다');
  await expect(items.nth(1)).toContainText(':tada:(으)로 반응했습니다');
  await expect(items.nth(2)).toContainText('@channel·@here로 알렸습니다');
  await expect(items.nth(3)).toContainText('님이 회원님을 멘션했습니다');
  const tabs = region.getByRole('tablist', { name: 'Activity 필터' });
  await expect(tabs.getByRole('tab')).toHaveText(['전체', '멘션', '리액션', '스레드']);
  await tabs.getByRole('tab', { name: '멘션' }).click();
  await expect(items).toHaveCount(2); // 멘션 + @channel
  await tabs.getByRole('tab', { name: '리액션' }).click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText(':tada:');
  await tabs.getByRole('tab', { name: '스레드' }).click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('스레드에 답글');
});

test('NOTI-02 Activity 항목을 누르면 원문으로 이동하고 그 항목을 읽음 처리하며, 사이드바 Activity에 안 읽은 수를 표시한다', async ({
  browser,
}) => {
  const [carolPage, bobPage] = [await loginAs(browser, 'carol'), await loginAs(browser, 'bob')];
  const carol = apiOf(carolPage);
  const bob = apiOf(bobPage);
  const wid = bob.ws('sae-a').id;
  await carol.call('POST', `/workspaces/${wid}/activity/read`, { all: true });
  await carolPage.reload();
  const link = sidebar(carolPage).getByRole('link', { name: /^Activity/ });
  await expect(link).toHaveAttribute('data-unread', 'false', { timeout: 15_000 });
  const c = await createChannel(bob, wid, uniqueName('qa-activity-open'), [carol.userId]);
  const tag = Date.now().toString(36);
  const m1 = await bob.sendDoc(wid, c.id, docOf(mentionUser(carol.userId), ` 첫째 ${tag}`));
  await bob.sendDoc(wid, c.id, docOf(mentionUser(carol.userId), ` 둘째 ${tag}`));
  await expect(link).toContainText('2', { timeout: 5_000 }); // 실시간으로 안 읽은 수
  await expect(link).toHaveAttribute('data-unread', 'true');
  await link.click();
  const item = activityRegion(carolPage)
    .getByRole('button')
    .filter({ hasText: `첫째 ${tag}` });
  await expect(item).toContainText('안 읽음');
  await item.click();
  await expect(heading(carolPage, c.name)).toBeVisible();
  await expect(carolPage.locator(`#msg-${m1.id}`)).toBeVisible();
  await expect(
    carolPage
      .locator(`#msg-${m1.id} [data-highlighted="true"]`)
      .or(carolPage.locator(`#msg-${m1.id}[data-highlighted="true"]`)),
  ).toHaveCount(1);
  await expect(link).toContainText('1');
  await link.click();
  await expect(
    activityRegion(carolPage)
      .getByRole('button')
      .filter({ hasText: `첫째 ${tag}` }),
  ).not.toContainText('안 읽음');
  await activityRegion(carolPage).getByRole('button', { name: '모두 읽음으로 표시' }).click();
  await expect(link).toHaveAttribute('data-unread', 'false');
});

// ───────────────────────────── SRCH-03 빠른 전환기
const switcher = (page: Page) => page.getByRole('dialog', { name: '빠른 전환' });
const switcherInput = (page: Page) =>
  switcher(page).getByRole('combobox', { name: '대화방이나 사람 찾기' });

test('SRCH-03 Ctrl/Cmd+K로 열고, 입력이 없으면 최근 방문한 대화방을 보여준다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  for (const name of ['품질', 'random']) {
    await sidebar(alice).getByRole('link', { name, exact: true }).click();
    await expect(heading(alice, name)).toBeVisible();
  }
  await alice.keyboard.press('ControlOrMeta+k');
  await expect(switcher(alice)).toBeVisible();
  await expect(switcherInput(alice)).toBeFocused();
  const recent = switcher(alice).getByRole('listbox', { name: '최근' });
  const names = await recent.getByRole('option').allTextContents();
  // 방금 본 random, 품질이 앞쪽에 (가장 최근 방문이 먼저)
  const ri = names.findIndex((n) => n.includes('random'));
  const qi = names.findIndex((n) => n.includes('품질'));
  expect(ri).toBeGreaterThanOrEqual(0);
  expect(qi).toBeGreaterThan(ri);
  await alice.keyboard.press('Escape');
  await expect(switcher(alice)).toHaveCount(0);
});

test('SRCH-03 채널·DM·사람을 퍼지 검색하고 ↑/↓로 고르고 Enter로 이동한다. 사람을 고르면 DM을 연다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  await alice.keyboard.press('ControlOrMeta+k');
  await switcherInput(alice).fill('rand');
  const channels = switcher(alice).getByRole('listbox', { name: '채널' });
  await expect(channels.getByRole('option').first()).toContainText('random');
  await expect(
    switcher(alice)
      .getByText(/결과 \d+개/)
      .first(),
  ).toBeAttached();
  await alice.keyboard.press('Enter');
  await expect(heading(alice, 'random')).toBeVisible();
  // 사람: 이름으로 찾아 ↓로 고르고 Enter → DM
  await alice.keyboard.press('ControlOrMeta+k');
  await switcherInput(alice).fill('도윤');
  const people = switcher(alice).getByRole('listbox', { name: '사람' });
  await expect(people.getByRole('option').first()).toContainText('도윤');
  const options = switcher(alice).getByRole('option');
  const n = await options.count();
  const target = await people.getByRole('option').first().getAttribute('id');
  for (let i = 0; i < n; i++) {
    if ((await switcherInput(alice).getAttribute('aria-activedescendant')) === target) break;
    await alice.keyboard.press('ArrowDown');
  }
  await expect(switcherInput(alice)).toHaveAttribute('aria-activedescendant', target!);
  await alice.keyboard.press('ArrowUp');
  await expect(switcherInput(alice)).not.toHaveAttribute('aria-activedescendant', target!);
  await alice.keyboard.press('ArrowDown');
  await alice.keyboard.press('Enter');
  await expect(heading(alice, /도윤/)).toBeVisible();
  await expect(alice).toHaveURL(/\/c\//);
});

test('SRCH-03 결과는 100ms 안에 나온다 (사이드바 데이터를 먼저 매칭: 입력 → 결과 갱신까지 p95)', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  await alice.keyboard.press('ControlOrMeta+k');
  await expect(switcherInput(alice)).toBeFocused();
  // 입력 이벤트 → "결과 N개"(또는 결과 없음) 문구가 바뀔 때까지의 시간을 브라우저 안에서 잰다
  await alice.evaluate(() => {
    const w = window as unknown as { __qs: { t0: number; times: number[] } };
    w.__qs = { t0: 0, times: [] };
    const dialog = document.querySelector('[role="dialog"]')!;
    const input = dialog.querySelector('[role="combobox"]')!;
    input.addEventListener('input', () => (w.__qs.t0 = performance.now()), true);
    new MutationObserver(() => {
      if (w.__qs.t0) {
        w.__qs.times.push(performance.now() - w.__qs.t0);
        w.__qs.t0 = 0;
      }
    }).observe(dialog, { childList: true, subtree: true, characterData: true });
  });
  const queries = [
    'g',
    'ge',
    'gen',
    'r',
    'ra',
    '품',
    '품질',
    '이',
    '이민',
    '박서',
    'esg',
    'd',
    'de',
    '공',
    '공지',
    '영',
    '영업',
    'x',
    '김',
    '정하',
  ];
  for (const q of queries) {
    await switcherInput(alice).fill('');
    await switcherInput(alice).pressSequentially(q);
    await expect(
      switcher(alice)
        .getByText(/결과 \d+개|결과가 없습니다/)
        .first(),
    ).toBeAttached();
  }
  const times = (await alice.evaluate(() => (window as any).__qs.times)) as number[];
  const sorted = [...times].sort((a, b) => a - b);
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!;
  test.info().annotations.push({
    type: 'SRCH-03',
    description: `n=${times.length} p50=${sorted[Math.floor(sorted.length / 2)]!.toFixed(1)}ms p95=${p95.toFixed(1)}ms max=${sorted.at(-1)!.toFixed(1)}ms`,
  });
  console.log(
    `SRCH-03 입력→결과 n=${times.length} p50=${sorted[Math.floor(sorted.length / 2)]!.toFixed(1)}ms p95=${p95.toFixed(1)}ms max=${sorted.at(-1)!.toFixed(1)}ms`,
  );
  expect(times.length).toBeGreaterThanOrEqual(queries.length);
  expect(p95).toBeLessThanOrEqual(100);
});

test('SRCH-03 퍼지 검색: 글자가 이어지지 않아도(부분 순서) 찾고, 한글 초성·자모 부분 순서로도 찾는다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  await alice.keyboard.press('ControlOrMeta+k');
  await switcherInput(alice).fill('rndm');
  await expect(
    switcher(alice).getByRole('listbox', { name: '채널' }).getByRole('option').first(),
  ).toContainText('random');
  // 한글: 초성("ㅂㅅㅇ" → 박서연), 자모 부분 순서("생베" → #생산-베트남)
  await switcherInput(alice).fill('ㅂㅅㅇ');
  await expect(
    switcher(alice).getByRole('listbox', { name: '사람' }).getByRole('option').first(),
  ).toContainText('박서연');
  await switcherInput(alice).fill('생베');
  await expect(
    switcher(alice).getByRole('listbox', { name: '채널' }).getByRole('option').first(),
  ).toContainText('생산-베트남');
  // 관계없는 글자는 찾지 않는다
  await switcherInput(alice).fill('zzqx');
  await expect(switcher(alice).getByText('결과가 없습니다.')).toBeVisible();
});

test('SRCH-03 사람은 이름으로도 찾는다 (표시 이름이 따로 있어도: "최도윤" → 표시 이름 "도윤")', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  // 서버는 이름으로 찾아 준다
  const server = (
    await api.call('GET', `/workspaces/${wid}/quick-switch?q=${encodeURIComponent('최도윤')}`)
  ).body;
  expect(server.items.some((i: any) => i.kind === 'user' && i.user.name === '최도윤')).toBe(true);
  await alice.keyboard.press('ControlOrMeta+k');
  await switcherInput(alice).fill('최도윤');
  await expect(
    switcher(alice).getByRole('listbox', { name: '사람' }).getByRole('option').first(),
  ).toContainText('도윤');
});
