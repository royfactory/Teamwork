import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { apiOf, composer, expect, loginAs, sidebar, test, threadPanel, unique } from './helpers';

// UX-04 768px 미만: 레일+사이드바는 왼쪽 드로어, 스레드 패널은 전체 화면 시트 (06 §4.2)
const PHONE = { width: 360, height: 740 };

const menuButton = (p: Page) => p.getByRole('button', { name: '워크스페이스와 대화방 목록 열기' });
const drawer = (p: Page) => p.getByRole('dialog', { name: '탐색' });

async function noHorizontalScroll(page: Page, label: string) {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: window.innerWidth,
  }));
  expect(scroll, `${label}: 가로 스크롤 없음`).toBeLessThanOrEqual(width);
}

test('UX-04 좁은 화면: 햄버거로 드로어를 열고 Esc·배경·닫기 버튼·대화방 선택으로 닫는다', async ({
  browser,
}) => {
  const page = await loginAs(browser, 'alice', { context: { viewport: PHONE } });
  // 처음에는 사이드바가 없고 본문만 보인다
  await expect(sidebar(page)).toHaveCount(0);
  await expect(composer(page)).toBeVisible();

  await menuButton(page).click();
  await expect(drawer(page)).toBeVisible();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');
  // 뒤 화면은 inert, 포커스는 드로어 안
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  expect(await drawer(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
  // Tab을 여러 번 눌러도 드로어 밖으로 나가지 않는다
  for (let i = 0; i < 40; i++) await page.keyboard.press('Tab');
  expect(await drawer(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);

  // Esc → 닫히고 햄버거로 포커스가 돌아온다
  await page.keyboard.press('Escape');
  await expect(drawer(page)).toHaveCount(0);
  await expect(menuButton(page)).toBeFocused();
  await expect(page.locator('main')).not.toHaveAttribute('inert', '');

  // 배경(드로어 오른쪽 빈 곳)을 누르면 닫힌다
  await menuButton(page).click();
  await expect(drawer(page)).toBeVisible();
  await page.mouse.click(PHONE.width - 10, PHONE.height / 2);
  await expect(drawer(page)).toHaveCount(0);

  // 닫기 버튼
  await menuButton(page).click();
  await drawer(page).getByRole('button', { name: '워크스페이스와 대화방 목록 닫기' }).click();
  await expect(drawer(page)).toHaveCount(0);

  // 대화방을 고르면 닫히고 그 대화방 작성기에 포커스
  await menuButton(page).click();
  await sidebar(page).getByRole('link', { name: 'random', exact: true }).click();
  await expect(drawer(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 2, name: 'random' })).toBeVisible();
  await expect(composer(page)).toBeFocused();
});

test('UX-04 좁은 화면: 스레드는 전체 화면, 뒤로 버튼·Esc로 닫는다', async ({ browser }) => {
  const page = await loginAs(browser, 'alice', { context: { viewport: PHONE } });
  const api = apiOf(page);
  const ws = api.ws('sae-a');
  const general = await api.channelByName(ws.id, 'general');
  const root = await api.send(ws.id, general.id, unique('좁은 화면 스레드'));
  await page.goto(`/w/${ws.id}/c/${general.id}?thread=${root.id}`);
  await expect(threadPanel(page)).toBeVisible();
  const box = await threadPanel(page).boundingBox();
  expect(box).toMatchObject({ x: 0, y: 0, width: PHONE.width });
  expect(Math.round(box!.height)).toBe(PHONE.height);
  // 대화방 작성기는 inert, 스레드 작성기는 보인다
  await expect(page.locator('section[aria-label="general"]')).toHaveAttribute('inert', '');
  const reply = threadPanel(page).getByRole('textbox', { name: '스레드에 답글' });
  await expect(reply).toBeVisible();
  for (let i = 0; i < 30; i++) await page.keyboard.press('Tab');
  expect(await threadPanel(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);

  await threadPanel(page).getByRole('button', { name: '대화방으로 돌아가기' }).click();
  await expect(threadPanel(page)).toHaveCount(0);
  await expect(page.locator('section[aria-label="general"]')).not.toHaveAttribute('inert', '');
  // 주소로 바로 연 시트라 연 요소가 없다 → <body>가 아니라 대화방 작성기로
  await expect(composer(page)).toBeFocused();

  await page.goto(`/w/${ws.id}/c/${general.id}?thread=${root.id}`);
  await expect(threadPanel(page)).toBeVisible();
  await page.getByRole('heading', { level: 2, name: '스레드' }).focus();
  await page.keyboard.press('Escape');
  await expect(threadPanel(page)).toHaveCount(0);
  await expect(composer(page)).toBeFocused();
});

test('UX-04 360·767px: 주요 화면에 가로 스크롤이 없고, 키보드가 올라와도 작성기가 보인다', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  for (const width of [360, 767]) {
    const page = await loginAs(browser, 'alice', { context: { viewport: { width, height: 740 } } });
    const api = apiOf(page);
    const ws = api.ws('sae-a');
    const general = await api.channelByName(ws.id, 'general');
    await noHorizontalScroll(page, `${width} 대화방`);
    await expect(composer(page)).toBeInViewport();

    // 모바일 키보드: 보이는 영역이 줄어도(visualViewport) 작성기는 화면 안에 있다
    await page.setViewportSize({ width, height: 400 });
    await expect(composer(page)).toBeInViewport();
    await page.setViewportSize({ width, height: 740 });

    await page.keyboard.press('ControlOrMeta+k');
    const switcher = page.getByRole('dialog', { name: '빠른 전환' });
    await expect(switcher).toBeVisible();
    const sb = await switcher.boundingBox();
    expect(sb!.x).toBeGreaterThanOrEqual(0);
    expect(sb!.x + sb!.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');

    await page.goto(`/w/${ws.id}/search?q=${encodeURIComponent('general')}`);
    await expect(page.getByRole('heading', { level: 2, name: /검색/ })).toBeVisible();
    await noHorizontalScroll(page, `${width} 검색`);

    await page.goto(`/w/${ws.id}/activity`);
    await expect(page.getByRole('heading', { level: 2, name: 'Activity' })).toBeVisible();
    await noHorizontalScroll(page, `${width} Activity`);

    await page.goto(`/w/${ws.id}/admin?tab=members`);
    // 표는 자기 영역 안에서 가로로 스크롤한다 (페이지는 스크롤하지 않는다)
    const region = page.getByRole('region', { name: /멤버 표/ });
    await expect(region).toBeVisible();
    await noHorizontalScroll(page, `${width} 관리`);

    await page.goto(`/w/${ws.id}/c/${general.id}`);
    if (width < 768) {
      await menuButton(page).click();
      await drawer(page).getByRole('button', { name: '설정' }).click();
    } else {
      await page.getByRole('button', { name: '설정' }).click();
    }
    const settings = page.getByRole('dialog', { name: '설정' });
    await expect(settings).toBeVisible();
    const db = await settings.boundingBox();
    expect(db!.x + db!.width).toBeLessThanOrEqual(width);
    await noHorizontalScroll(page, `${width} 설정`);
    await page.close();
  }
});

test('UX-04 UX-06 좁은 화면 드로어를 연 상태도 axe serious·critical이 없다', async ({
  browser,
}) => {
  const page = await loginAs(browser, 'alice', { context: { viewport: PHONE } });
  await menuButton(page).click();
  await expect(drawer(page)).toBeVisible();
  await page.waitForTimeout(400);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  if (violations.length)
    console.log(
      JSON.stringify(
        violations.map((v) => [v.id, v.impact, v.nodes[0]?.html]),
        null,
        1,
      ),
    );
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
});
