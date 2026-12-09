import type { Page } from '@playwright/test';
import { apiOnly, join, openWorkspace, patchMember, railLink, testWorkspace } from './adm';
import { file, png } from './files';
import { apiOf, createChannel, expect, loginAs, sidebar, test, uniqueName } from './helpers';

// WS-05 워크스페이스 설정. 테스트마다 새 워크스페이스(zack 소유)에서만 바꾼다

test.describe.configure({ timeout: 90_000 });

const settingsForm = (page: Page) => page.getByRole('tabpanel', { name: '설정' });
async function attach(page: Page, f: ReturnType<typeof file>) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '파일 첨부' }).click();
  await (await chooser).setFiles(f);
}

test('WS-05 이름·기본 채널·초대 권한·파일 크기 한도를 바꾸면 다른 멤버 화면에 실시간으로 반영되고, 파일 한도는 업로드 전 검사에 쓰인다', async ({
  browser,
}) => {
  const [zack, paulPage] = await Promise.all([loginAs(browser, 'zack'), loginAs(browser, 'paul')]);
  const owner = apiOf(zack);
  const paul = apiOf(paulPage);
  const ws = await testWorkspace(owner, [paul]);
  const def = await createChannel(owner, ws.id, uniqueName('qa-ws05-def'));
  // Q6: 일반 멤버가 만든 초대 링크 (관리자만으로 바꾸면 폐기된다)
  const memberLink = await paul.call('POST', `/workspaces/${ws.id}/invite-links`, {
    expiresIn: '7d',
    maxUses: null,
  });
  expect(memberLink.status).toBe(201);

  await openWorkspace(paulPage, ws, `/c/${ws.generalId}`);
  await expect(sidebar(paulPage).getByRole('button', { name: '팀원 초대' })).toBeVisible();
  await openWorkspace(zack, ws, '/admin?tab=settings');
  const form = settingsForm(zack);
  const newName = `${ws.name} 바뀜`;
  await form.getByRole('textbox', { name: '워크스페이스 이름' }).fill(newName);
  await form.getByRole('checkbox', { name: `#${def.name}` }).check();
  const who = form.getByRole('combobox', { name: '초대할 수 있는 사람' });
  await who.selectOption({ label: '관리자만' });
  await expect(form).toContainText('저장하면 일반 멤버가 만든 초대 링크는 폐기됩니다.');
  const size = form.getByRole('spinbutton', { name: '파일 크기 한도(MB)' });
  await expect(size).toHaveValue('100'); // 기본 100MB
  // 범위 밖은 저장할 수 없다
  await size.fill('2000');
  await expect(form.getByRole('button', { name: '저장' })).toBeDisabled();
  await size.fill('1');
  await form.getByRole('button', { name: '저장' }).click();
  await expect(form.getByRole('status').filter({ hasText: '저장했습니다' })).toBeVisible();

  // 다른 멤버(paul) 화면: 이름(사이드바·레일), 초대 버튼이 새로고침 없이 바뀐다 (workspace.updated)
  await expect(sidebar(paulPage).getByRole('heading', { level: 1 })).toHaveText(newName);
  await expect(railLink(paulPage, newName)).toBeVisible();
  await expect(sidebar(paulPage).getByRole('button', { name: '팀원 초대' })).toHaveCount(0);
  // 파일 한도 1MB: 업로드 전에 거절 (POST /files·PUT 없음)
  const posts: string[] = [];
  paulPage.on('request', (r) => {
    if ((r.method() === 'POST' && /\/files$/.test(r.url())) || r.method() === 'PUT')
      posts.push(r.url());
  });
  await attach(
    paulPage,
    file('big.bin', 'application/octet-stream', Buffer.alloc(2 * 1024 * 1024, 1)),
  );
  await expect(paulPage.getByText('big.bin: 1MB보다 큰 파일은 올릴 수 없습니다.')).toBeAttached();
  expect(posts).toEqual([]);

  // Q6: 일반 멤버의 링크는 폐기(410), 소유자 링크는 그대로
  const ryan = await apiOnly(browser, 'ryan');
  expect((await ryan.call('GET', `/invites/${memberLink.body.token}`)).status).toBe(410);
  expect((await ryan.call('GET', `/invites/${ws.token}`)).status).toBe(200);
  // 일반 멤버는 새 링크를 만들 수 없다
  expect(
    (await paul.call('POST', `/workspaces/${ws.id}/invite-links`, { expiresIn: '1d', maxUses: 1 }))
      .status,
  ).toBe(403);
  // 기본 채널: 새로 참여한 멤버는 #general과 기본 채널에 들어간다
  await join(ryan, ws.token);
  const boot = (await ryan.call('GET', `/workspaces/${ws.id}/bootstrap`)).body;
  const names = boot.channels.map((c: { name: string | null }) => c.name);
  expect(names).toEqual(expect.arrayContaining(['general', def.name]));
  // 새로고침 뒤에도 값이 남아 있다
  await zack.reload();
  await expect(
    settingsForm(zack).getByRole('spinbutton', { name: '파일 크기 한도(MB)' }),
  ).toHaveValue('1', {
    timeout: 15_000,
  });
  await expect(
    settingsForm(zack).getByRole('combobox', { name: '초대할 수 있는 사람' }),
  ).toHaveValue('admins');
});

test('WS-05 아이콘을 올리면 정사각형으로 처리되어 다른 멤버의 레일에 보인다', async ({
  browser,
}) => {
  const [zack, paulPage] = await Promise.all([loginAs(browser, 'zack'), loginAs(browser, 'paul')]);
  const owner = apiOf(zack);
  const ws = await testWorkspace(owner, [apiOf(paulPage)]);
  await openWorkspace(paulPage, ws);
  await expect(railLink(paulPage, ws.name).locator('img')).toHaveCount(0);
  await openWorkspace(zack, ws, '/admin?tab=settings');
  const chooser = zack.waitForEvent('filechooser');
  await zack.getByRole('button', { name: '아이콘 올리기' }).click();
  await (await chooser).setFiles(file('icon.png', 'image/png', png(300, 150, [200, 40, 40])));
  await expect(
    zack.getByText('아이콘을 처리하는 중입니다. 곧 모든 멤버에게 보입니다.'),
  ).toBeVisible();
  // 처리가 끝나면 workspace.updated → paul 레일에 아이콘 이미지
  const img = railLink(paulPage, ws.name).locator('img');
  await expect(img).toHaveCount(1, { timeout: 30_000 });
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), {
      timeout: 15_000,
    })
    .toBeGreaterThan(0);
  const [w, h] = await img.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]);
  expect(w).toBe(h);
  expect([32, 72, 192]).toContain(w);
  expect(await img.getAttribute('src')).toMatch(/workspace-icons\/.*sig=/);
  // 소유자 자신의 레일에도
  await expect(railLink(zack, ws.name).locator('img')).toHaveCount(1);
  await expect(zack.getByRole('button', { name: '아이콘 바꾸기' })).toBeVisible();
});

test('WS-05 slug는 소유자만 확인 대화상자를 거쳐 바꾸고(관리자는 읽기 전용, 서버 403), 이전 /s/{old} 주소는 새 워크스페이스로 보낸다', async ({
  browser,
}) => {
  const [zack, paulPage] = await Promise.all([loginAs(browser, 'zack'), loginAs(browser, 'paul')]);
  const owner = apiOf(zack);
  const paul = apiOf(paulPage);
  const ws = await testWorkspace(owner, [paul]);
  await patchMember(owner, ws.id, paul.userId, { role: 'admin' });

  // 관리자(paul): 주소 입력란이 없고 안내만
  await openWorkspace(paulPage, ws, '/admin?tab=settings');
  const pForm = settingsForm(paulPage);
  await expect(pForm.getByText('주소는 소유자만 바꿀 수 있습니다.')).toBeVisible();
  await expect(pForm.getByRole('textbox', { name: '워크스페이스 주소(slug)' })).toHaveCount(0);
  expect((await paul.call('PATCH', `/workspaces/${ws.id}`, { slug: `${ws.slug}-x` })).status).toBe(
    403,
  );

  // 소유자: 바꾸면 경고, 저장하면 확인 대화상자
  await openWorkspace(zack, ws, '/admin?tab=settings');
  const form = settingsForm(zack);
  const slug = form.getByRole('textbox', { name: '워크스페이스 주소(slug)' });
  const newSlug = `${ws.slug}-n`.slice(0, 30);
  await slug.fill(newSlug);
  await expect(form).toContainText('30일 동안만 새 주소로 연결되고');
  await form.getByRole('button', { name: '저장' }).click();
  const dlg = zack.getByRole('dialog', { name: '워크스페이스 주소를 바꿀까요?' });
  await expect(dlg).toContainText(`/s/${ws.slug}`);
  await expect(dlg).toContainText(`/s/${newSlug}`);
  // 취소하면 바뀌지 않는다
  await dlg.getByRole('button', { name: '취소' }).click();
  await expect(dlg).toHaveCount(0);
  const unchanged = (await owner.call('GET', `/workspaces/${ws.id}`)).body;
  expect(unchanged.workspace?.slug ?? unchanged.slug).toBe(ws.slug);
  await form.getByRole('button', { name: '저장' }).click();
  await dlg.getByRole('button', { name: '주소 바꾸기' }).click();
  await expect(form.getByRole('status').filter({ hasText: '저장했습니다' })).toBeVisible();

  // 이전 주소 → 새 워크스페이스 (경로·쿼리 유지)
  await paulPage.goto(`/s/${ws.slug}/c/${ws.generalId}?from=old`);
  await expect(paulPage).toHaveURL(new RegExp(`/w/${ws.id}/c/${ws.generalId}\\?from=old$`), {
    timeout: 15_000,
  });
  await expect(paulPage.getByRole('heading', { level: 2, name: 'general' })).toBeVisible({
    timeout: 15_000,
  });
  const resolved = (await paul.call('GET', `/workspaces/by-slug/${ws.slug}`)).body;
  expect(resolved).toMatchObject({ workspaceId: ws.id, slug: newSlug, redirected: true });
  // 새 주소도
  await paulPage.goto(`/s/${newSlug}`);
  await expect(paulPage).toHaveURL(new RegExp(`/w/${ws.id}`), { timeout: 15_000 });
  // 멤버가 아니면 이전 주소로도 찾을 수 없다
  const ryan = await apiOnly(browser, 'ryan');
  expect((await ryan.call('GET', `/workspaces/by-slug/${ws.slug}`)).status).toBe(404);
});
