import type { Page } from '@playwright/test';
import { file, png } from './files';
import { apiOf, createChannel, expect, loginAs, rail, test, unique, uniqueName } from './helpers';

async function openProfile(page: Page) {
  await rail(page).getByRole('button', { name: '설정' }).click();
  const dlg = page.getByRole('dialog', { name: '설정' });
  await dlg.getByRole('tab', { name: '프로필' }).click();
  return dlg;
}
async function choose(
  page: Page,
  button: ReturnType<Page['getByRole']>,
  f: ReturnType<typeof file>,
) {
  const chooser = page.waitForEvent('filechooser');
  await button.click();
  await (await chooser).setFiles(f);
}

test('AUTH-06 아바타를 올리면 서버가 정사각형으로 잘라 보여주고, 다른 멤버 화면에도 바로 반영되며, 삭제(확인)하면 이름 머리글자로 돌아간다', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const quinn = await loginAs(browser, 'quinn');
  const alice = await loginAs(browser, 'alice');
  const q = apiOf(quinn);
  const wid = q.ws('sae-a').id;
  const c = await createChannel(q, wid, uniqueName('qa-avatar'), [apiOf(alice).userId]);
  const m = await q.send(wid, c.id, unique('아바타 확인'));
  await alice.goto(`/w/${wid}/c/${c.id}`);
  await expect(alice.locator(`#msg-${m.id}`)).toBeVisible({ timeout: 15_000 });
  const avatarImg = alice.locator(`#msg-${m.id} img`).first();
  try {
    const dlg = await openProfile(quinn);
    await choose(
      quinn,
      dlg.getByRole('button', { name: /^사진 (올리기|바꾸기)$/ }),
      file('wide.png', 'image/png', png(400, 200, [200, 40, 40])),
    );
    await expect(dlg.getByText(/사진을 올렸습니다|프로필 사진 올리는 중/).first()).toBeVisible();
    // 다른 멤버 화면(메시지 목록)에 새로고침 없이 나타난다 (user.updated)
    await expect(avatarImg).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(() => avatarImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), {
        timeout: 15_000,
      })
      .toBeGreaterThan(0);
    const [w, h] = await avatarImg.evaluate((el: HTMLImageElement) => [
      el.naturalWidth,
      el.naturalHeight,
    ]);
    expect(w).toBe(h); // 정사각형으로 잘랐다
    expect([32, 72, 192]).toContain(w); // 3가지 크기 중 하나
    const src = await avatarImg.getAttribute('src');
    expect(src).toMatch(/exp=\d+.*sig=|sig=.*exp=\d+/); // 서명·만료가 있는 URL
    // 삭제 → 확인 → 머리글자
    await expect(dlg.getByRole('button', { name: '사진 바꾸기' })).toBeVisible({ timeout: 15_000 });
    await dlg.getByRole('button', { name: '사진 삭제' }).click();
    const confirm = quinn.getByRole('dialog', { name: '프로필 사진을 지울까요?' });
    await confirm.getByRole('button', { name: '사진 삭제' }).click();
    await expect(dlg.getByText('프로필 사진을 지웠습니다.')).toBeVisible();
    await expect(alice.locator(`#msg-${m.id} img`)).toHaveCount(0, { timeout: 10_000 });
  } finally {
    await q.call('DELETE', '/me/avatar').catch(() => {});
  }
});

test('AUTH-06 아바타는 JPG/PNG/GIF/WebP, 최대 5MB까지 (넘거나 다른 형식이면 올리기 전에 거절한다)', async ({
  browser,
}) => {
  const quinn = await loginAs(browser, 'quinn');
  const dlg = await openProfile(quinn);
  const posts: string[] = [];
  quinn.on('request', (r) => {
    if (r.method() !== 'GET' && /avatar|\/files$/.test(r.url())) posts.push(r.url());
  });
  await choose(
    quinn,
    dlg.getByRole('button', { name: /^사진 (올리기|바꾸기)$/ }),
    file('big.png', 'image/png', Buffer.concat([png(10, 10), Buffer.alloc(5 * 1024 * 1024 + 1)])),
  );
  await expect(dlg.getByText('프로필 사진은 5MB까지 올릴 수 있습니다.')).toBeVisible();
  await choose(
    quinn,
    dlg.getByRole('button', { name: /^사진 (올리기|바꾸기)$/ }),
    file('notes.txt', 'text/plain', Buffer.from('not an image')),
  );
  await expect(dlg.getByText('JPG, PNG, GIF, WebP 이미지만 올릴 수 있습니다.')).toBeVisible();
  expect(posts).toEqual([]);
});
