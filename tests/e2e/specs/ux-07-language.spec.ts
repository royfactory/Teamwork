import { apiOf, composer, expect, loginAs, test } from './helpers';

// UX-07 화면 언어는 서버(MeDto.locale)에 저장되고, 같은 사람의 다른 창은 me.updated로 따라온다.
// 다른 spec이 한국어 이름으로 찾으므로 끝나면 ko로 되돌린다
const USER = 'zack';

test('UX-07 설정에서 English로 바꾸면 다른 창도 me.updated로 영어로 바뀌고, 다시 로그인해도 유지된다', async ({
  browser,
}) => {
  const a = await loginAs(browser, USER);
  const b = await loginAs(browser, USER);
  try {
    await a.getByRole('button', { name: '설정' }).click();
    const dialog = a.getByRole('dialog', { name: '설정' });
    await dialog.getByRole('tab', { name: '일반' }).click();
    await dialog.getByRole('combobox', { name: '언어' }).selectOption('en');
    await dialog.getByRole('button', { name: '저장' }).click();

    // 바꾼 창: 다시 불러와 영어
    await expect(a.getByRole('textbox', { name: 'Message input' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(a.locator('html')).toHaveAttribute('lang', 'en');
    // 다른 창: me.updated를 받아 다시 불러온다
    await expect(b.getByRole('textbox', { name: 'Message input' })).toBeVisible({
      timeout: 15_000,
    });
    // 서버 값이 기준: 새 기기(캐시 없음)로 로그인해도 영어
    const c = await loginAs(browser, USER, { path: '/' });
    await expect(c.getByRole('textbox', { name: 'Message input' })).toBeVisible({
      timeout: 15_000,
    });

    // 브라우저 따르기(null): 브라우저가 ko-KR이라 한국어로 돌아온다
    await a.getByRole('button', { name: 'Settings' }).click();
    const d2 = a.getByRole('dialog', { name: 'Settings' });
    await d2.getByRole('tab', { name: 'General' }).click();
    await d2.getByRole('combobox', { name: 'Language' }).selectOption('auto');
    await d2.getByRole('button', { name: 'Save' }).click();
    await expect(composer(a)).toBeVisible({ timeout: 15_000 });
    await expect(composer(b)).toBeVisible({ timeout: 15_000 });
  } finally {
    await apiOf(a).call('PATCH', '/me', { locale: 'ko' });
  }
});
