import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { apiOf, expect, loginAs, newContext, test, unique } from './helpers';

// UX-06 주요 화면 접근성 자동 검사 (axe-core, WCAG 2.1 A·AA). 라이트·다크 테마 각각 한 번씩.
// serious·critical은 실패로 본다. moderate·minor는 목록만 남긴다(보고서·로그에서 확인)

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function audit(page: Page, screen: string) {
  // 전환 애니메이션(200ms)·지연 로딩이 끝난 뒤 검사한다 (WebSocket·폴링이 있어 networkidle은 오지 않는다)
  await page.waitForTimeout(600);
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const summary = violations.map((v) => ({
    screen,
    id: v.id,
    impact: v.impact,
    nodes: v.nodes.length,
    sample: v.nodes.slice(0, 3).map((n) => ({
      target: n.target.join(' '),
      html: n.html.slice(0, 200),
      why: process.env.WEAVE_AXE_VERBOSE ? n.failureSummary : undefined,
    })),
  }));
  if (summary.length) console.log(`[axe] ${screen}\n${JSON.stringify(summary, null, 2)}`);
  return summary.filter((v) => v.impact === 'serious' || v.impact === 'critical');
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`UX-06 axe (${theme})`, () => {
    test.use({ colorScheme: theme });

    test(`UX-06 로그인 화면 (${theme})`, async ({ browser }) => {
      const ctx = await newContext(browser, { colorScheme: theme });
      const page = await ctx.newPage();
      await page.goto('/');
      await expect(page.getByRole('button', { name: '로그인', exact: true })).toBeVisible();
      expect(await audit(page, `login/${theme}`)).toEqual([]);
    });

    test(`UX-06 대화방·스레드·검색·설정·관리·Activity (${theme})`, async ({ browser }) => {
      test.setTimeout(90_000);
      const page = await loginAs(browser, 'alice', { context: { colorScheme: theme } });
      const api = apiOf(page);
      const ws = api.ws('sae-a');
      const failures = [];

      failures.push(...(await audit(page, `channel/${theme}`)));

      // 스레드 패널
      const general = await api.channelByName(ws.id, 'general');
      const root = await api.send(ws.id, general.id, unique('axe 스레드 루트'));
      await page.goto(`/w/${ws.id}/c/${general.id}?thread=${root.id}`);
      await expect(page.getByRole('complementary', { name: '스레드' })).toBeVisible();
      failures.push(...(await audit(page, `thread/${theme}`)));

      // 검색
      await page.goto(`/w/${ws.id}/search?q=${encodeURIComponent('axe')}`);
      await expect(page.getByRole('heading', { level: 2, name: /검색/ })).toBeVisible();
      failures.push(...(await audit(page, `search/${theme}`)));

      // Activity
      await page.goto(`/w/${ws.id}/activity`);
      await expect(page.getByRole('heading', { level: 2, name: 'Activity' })).toBeVisible();
      failures.push(...(await audit(page, `activity/${theme}`)));

      // 관리 (alice는 소유자)
      await page.goto(`/w/${ws.id}/admin?tab=members`);
      await expect(page.getByRole('table')).toBeVisible();
      failures.push(...(await audit(page, `admin/${theme}`)));

      // 설정 대화상자
      await page.goto(`/w/${ws.id}/c/${general.id}`);
      await page.getByRole('button', { name: '설정' }).click();
      await expect(page.getByRole('dialog', { name: '설정' })).toBeVisible();
      failures.push(...(await audit(page, `settings/${theme}`)));

      expect(failures).toEqual([]);
    });
  });
}

// UX-04·UX-07 좁은 화면(360px)에서 한국어·영어로 한 번씩: 드로어, 스레드 전체 화면 시트, 읽기 전용 DM 안내(CH-06).
// 화면 언어는 서버 값(MeDto.locale)이 기준이라 전용 계정의 locale을 바꾸고 끝나면 ko로 되돌린다.
// 읽기 전용 DM은 bootstrap 응답의 readOnlyReason만 바꿔 만든다(상대를 실제로 비활성화하면 다른 spec에 영향)
const PHONE = { width: 360, height: 740 };
const TEXT = {
  ko: {
    composer: '메시지 입력',
    openNav: '워크스페이스와 대화방 목록 열기',
    thread: '스레드',
    readOnly: '비활성화된 멤버와의 대화는 읽기 전용입니다',
  },
  en: {
    composer: 'Message input',
    openNav: 'Open workspaces and conversations',
    thread: 'Thread',
    readOnly: 'Conversations with deactivated members are read-only',
  },
} as const;

for (const [lang, theme] of [
  ['ko', 'light'],
  ['en', 'dark'],
] as const) {
  test(`UX-04 UX-06 UX-07 360px ${lang}/${theme}: 드로어·스레드 시트·읽기 전용 DM`, async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const tx = TEXT[lang];
    const page = await loginAs(browser, 'yuna', {
      context: { viewport: PHONE, colorScheme: theme },
    });
    const api = apiOf(page);
    const ws = api.ws('sae-a');
    try {
      await api.call('PATCH', '/me', { locale: lang });
      const general = await api.channelByName(ws.id, 'general');
      const bob = (await api.call('GET', `/workspaces/${ws.id}/bootstrap`)).body.users.find(
        (u: { email: string }) => u.email === 'bob@sae-a.test',
      );
      const dm = (
        await api.call('POST', `/workspaces/${ws.id}/conversations/dm`, { userIds: [bob.id] })
      ).body;
      await api.send(ws.id, dm.id, unique('읽기 전용 DM 기록'));
      await page.route(`**/api/v1/workspaces/${ws.id}/bootstrap`, async (route) => {
        const res = await route.fetch();
        const json = await res.json();
        for (const c of json.channels) if (c.id === dm.id) c.readOnlyReason = 'peer_deactivated';
        await route.fulfill({ response: res, json });
      });
      await page.goto(`/w/${ws.id}/c/${general.id}`);
      await expect(page.getByRole('textbox', { name: tx.composer })).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      const failures = [];

      await page.getByRole('button', { name: tx.openNav }).click();
      await expect(page.locator('[data-modal-layer]')).toBeVisible();
      failures.push(...(await audit(page, `360/${lang}/${theme}/drawer`)));
      await page.keyboard.press('Escape');

      const root = await api.send(ws.id, general.id, unique('360 스레드'));
      await page.goto(`/w/${ws.id}/c/${general.id}?thread=${root.id}`);
      await expect(page.getByRole('complementary', { name: tx.thread })).toBeVisible();
      failures.push(...(await audit(page, `360/${lang}/${theme}/thread`)));

      await page.goto(`/w/${ws.id}/c/${dm.id}`);
      await expect(page.getByText(tx.readOnly)).toBeVisible();
      await expect(page.getByRole('textbox', { name: tx.composer })).toHaveCount(0);
      failures.push(...(await audit(page, `360/${lang}/${theme}/readonly-dm`)));

      expect(failures).toEqual([]);
    } finally {
      await api.call('PATCH', '/me', { locale: 'ko' });
    }
  });
}
