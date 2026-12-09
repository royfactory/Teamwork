import type { Page } from '@playwright/test';
import {
  apiOf,
  composer,
  createChannel,
  expect,
  loginAs,
  openChannel,
  sidebar,
  sql,
  test,
  threadPanel,
  unique,
  uniqueName,
} from './helpers';

// M4 회귀: 작성기 자동 포커스가 늦게(setTimeout 0) 걸리고, 다른 입력란·대화상자에 포커스가 있으면 건너뛴다
// (apps/web/src/lib/focusGuard.ts). MSG-01 작성기는 대화방 전환·스레드 열기·대화상자 닫기 뒤 바로 입력할 수 있어야 한다

const threadComposer = (p: Page) => threadPanel(p).getByRole('textbox', { name: '스레드에 답글' });
const switcher = (p: Page) => p.getByRole('dialog', { name: '빠른 전환' });
const switcherInput = (p: Page) =>
  switcher(p).getByRole('combobox', { name: '대화방이나 사람 찾기' });

test('MSG-01 사이드바로 대화방을 바꾸면 작성기에 포커스가 가고 바로 입력된다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  await expect(composer(alice)).toBeFocused();
  await openChannel(alice, 'random');
  await expect(composer(alice)).toBeFocused();
  await alice.keyboard.type('바로 입력');
  await expect(composer(alice)).toContainText('바로 입력');
  // 임시 저장(MSG-10)을 남기지 않는다: 지우고 서버에서도 사라질 때까지 기다린다 (다른 spec의 사이드바 표시에 섞인다)
  await alice.keyboard.press('ControlOrMeta+a');
  await alice.keyboard.press('Backspace');
  await expect(composer(alice)).toHaveText('');
  const random = sidebar(alice).getByRole('link', { name: 'random', exact: true });
  await openChannel(alice, 'general');
  await expect(composer(alice)).toBeFocused();
  await expect(random).not.toHaveAccessibleDescription(/임시 저장됨/);
  await expect
    .poll(
      () =>
        sql(
          `SELECT count(*) FROM drafts d JOIN channels c ON c.id = d.channel_id WHERE d.user_id = '${apiOf(alice).userId}' AND c.name = 'random' AND d.thread_root_id IS NULL`,
        ),
      { timeout: 10_000 },
    )
    .toBe('0');
});

test('MSG-01 THR-01 스레드를 열면 스레드 작성기에 포커스가 간다', async ({ browser }) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const c = await createChannel(api, wid, uniqueName('m4-focus-thr'));
  await openChannel(alice, c.name);
  const root = await api.send(wid, c.id, unique('포커스 루트'));
  const row = alice.locator(`#msg-${root.id}`);
  await row.hover();
  await row.getByRole('button', { name: '스레드에 답장' }).click();
  await expect(threadComposer(alice)).toBeFocused();
});

test('MSG-01 SRCH-03 빠른 전환기(Ctrl/Cmd+K)로 대화방을 고르면 대화상자가 닫히고 작성기에 포커스가 간다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  await alice.keyboard.press('ControlOrMeta+k');
  await expect(switcherInput(alice)).toBeFocused();
  await alice.keyboard.type('random');
  await switcher(alice)
    .getByRole('option', { name: /random/ })
    .first()
    .click();
  await expect(alice.getByRole('heading', { level: 2, name: 'random' })).toBeVisible();
  await expect(switcher(alice)).toHaveCount(0);
  await expect(composer(alice)).toBeFocused();
});

test('MSG-01 대화상자(빠른 전환기)를 Esc로 닫으면 작성기로 포커스가 돌아온다', async ({
  browser,
}) => {
  // M4 QA(2026-12-09)에서 찾은 문제: 대화상자가 언마운트되며 닫혀 포커스가 <body>로 갔다.
  // WorkspaceLayout의 useRestoreFocus(lib/restoreFocus.ts)가 열기 전 포커스로 돌려준다
  const alice = await loginAs(browser, 'alice');
  await expect(composer(alice)).toBeFocused();
  await alice.keyboard.press('ControlOrMeta+k');
  await expect(switcherInput(alice)).toBeFocused();
  await alice.keyboard.press('Escape');
  await expect(switcher(alice)).toHaveCount(0);
  await expect(composer(alice)).toBeFocused();
});

test('SRCH-01 검색창에 포커스를 둔 채 대화방을 바꿔도(작성기가 늦게 떠도) 검색창 포커스를 빼앗지 않는다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const search = alice.getByRole('combobox', { name: '검색' });
  // 링크 클릭으로 대화방을 바꾸자마자 검색창으로 포커스를 옮긴다 (작성기 lazy 로드보다 먼저)
  await sidebar(alice).getByRole('link', { name: 'random', exact: true }).click();
  await search.focus();
  await expect(alice.getByRole('heading', { level: 2, name: 'random' })).toBeVisible();
  await expect(composer(alice)).toBeVisible();
  await expect(search).toBeFocused();
});
