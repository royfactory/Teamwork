import {
  apiOf,
  createChannel,
  expect,
  loginAs,
  messageLog,
  test,
  unique,
  uniqueName,
} from './helpers';

// DESK-05 웹에서 메시지 링크로 들어오면 "데스크톱 앱에서 열기"를 제안한다 (브라우저, 데스크톱 셸 없음)

test('DESK-05 웹에서 메시지 링크로 처음 들어오면 "데스크톱 앱에서 열기"를 제안하고, 누르면 saeaweave:// 링크로 넘긴다', async ({
  browser,
}) => {
  const bob = await loginAs(browser, 'bob');
  const api = apiOf(bob);
  const wid = api.ws('sae-a').id;
  const c = await createChannel(api, wid, uniqueName('m4-offer'));
  const text = unique('데스크톱 제안');
  const m = await api.send(wid, c.id, text);

  // 메시지 링크로 처음 연다 (localStorage는 새 컨텍스트라 비어 있다)
  const page = await loginAs(browser, 'bob', { path: `/w/${wid}/c/${c.id}?m=${m.id}` });
  await expect(messageLog(page).getByText(text)).toBeVisible({ timeout: 15_000 });
  const open = page.getByRole('button', { name: '데스크톱 앱에서 열기' });
  await expect(open).toBeVisible();
  await expect(
    page.getByText('세아위브 데스크톱 앱이 설치되어 있으면 이 메시지를 앱에서 열 수 있습니다.'),
  ).toBeVisible();

  // 누르면 location.href = saeaweave://… → 브라우저가 OS에 넘긴다(앱이 없는 환경이라 요청은 실패로 끝난다)
  const [req] = await Promise.all([
    page.waitForEvent('requestfailed', { predicate: (r) => r.url().startsWith('saeaweave:') }),
    open.click(),
  ]);
  expect(req.url()).toBe(`saeaweave://workspace/sae-a/channel/${c.id}/message/${m.id}`);

  // 닫으면 이 기기에서 다시 보이지 않는다
  await page.getByRole('button', { name: '데스크톱 앱 안내 닫기' }).click();
  await expect(open).toHaveCount(0);
  await page.reload();
  await expect(messageLog(page).getByText(text)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: '데스크톱 앱에서 열기' })).toHaveCount(0);
});

test('DESK-05 메시지 링크가 아닌 주소로 들어오면 제안하지 않는다', async ({ browser }) => {
  const page = await loginAs(browser, 'bob');
  await expect(page.getByRole('button', { name: '데스크톱 앱에서 열기' })).toHaveCount(0);
});
