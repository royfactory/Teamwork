import type { Page } from '@playwright/test';
import {
  apiOnly,
  memberMenuButton,
  memberRow,
  memberTable,
  openWorkspace,
  openWorkspaceMenu,
  patchMember,
  testWorkspace,
} from './adm';
import { apiOf, expect, loginAs, PASSWORD, test } from './helpers';

// ADM-01 역할 관리: 관리자 화면 멤버 목록·검색·필터·더 보기·마지막 활동, 관리자 지정·해제, 소유권 이전(비밀번호 확인)
// 모든 변경은 테스트마다 새로 만든 워크스페이스(zack 소유)에서 한다

/** 멤버 목록 요청에 limit을 붙여 페이지를 작게 만든다 (서버 커서 페이지 그대로, 기본 50명은 시드로 채울 수 없다) */
async function smallPages(page: Page, wid: string, limit: number) {
  await page.route(
    (u) => u.pathname === `/api/v1/workspaces/${wid}/members`,
    (route) => {
      const u = new URL(route.request().url());
      u.searchParams.set('limit', String(limit));
      return route.continue({ url: u.toString() });
    },
  );
}
const rows = (page: Page) => memberTable(page).getByRole('rowheader');

test('ADM-01 관리자 화면 멤버 목록: 이름·이메일·역할·상태·가입일·마지막 활동, 검색·역할·상태 필터, "더 보기"(포커스 유지)', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const zack = await loginAs(browser, 'zack');
  const owner = apiOf(zack);
  const [paul, quinn, ryan, sara] = await Promise.all(
    ['paul', 'quinn', 'ryan', 'sara'].map((h) => apiOnly(browser, h)),
  );
  const ws = await testWorkspace(owner, [paul!, quinn!, ryan!, sara!]);
  await patchMember(owner, ws.id, ryan!.userId, { status: 'deactivated' });
  // paul만 이 워크스페이스 API를 쓴다 → 마지막 활동이 남는다
  expect((await paul!.call('GET', `/workspaces/${ws.id}/bootstrap`)).status).toBe(200);

  await smallPages(zack, ws.id, 2);
  await openWorkspace(zack, ws, '/admin?tab=members');
  await expect(zack.getByRole('heading', { level: 2, name: `${ws.name} 관리` })).toBeVisible();
  const table = memberTable(zack);
  for (const col of ['이름', '이메일', '역할', '상태', '가입일', '마지막 활동'])
    await expect(table.getByRole('columnheader', { name: col, exact: true })).toBeVisible();

  // 더 보기: 2명씩. 누르면 새로 받은 첫 줄로 포커스가 간다 (버튼이 사라져도 포커스를 잃지 않는다)
  await expect(rows(zack)).toHaveCount(2);
  const more = zack.getByRole('button', { name: '더 보기' });
  await more.click();
  await expect(rows(zack)).toHaveCount(4);
  await expect(rows(zack).nth(2)).toBeFocused();
  await more.focus();
  await zack.keyboard.press('Enter');
  await expect(rows(zack)).toHaveCount(5); // 기본은 활성 + 비활성화 (나간 멤버 제외)
  await expect(rows(zack).nth(4)).toBeFocused();
  await expect(more).toHaveCount(0);
  await expect(table).toHaveAccessibleName('멤버 목록: 5명 표시됨');

  // 한 줄의 내용: 이메일, 역할, 상태, 가입일(time), 마지막 활동
  const paulRow = memberRow(zack, '우진');
  await expect(paulRow).toContainText('paul@sae-a.test');
  await expect(paulRow).toContainText('멤버');
  await expect(paulRow).toContainText('활성');
  await expect(paulRow.locator('time')).toHaveCount(2); // 가입일 + 마지막 활동
  const quinnRow = memberRow(zack, '안소율');
  await expect(quinnRow).toContainText('기록 없음'); // 이 워크스페이스를 쓴 적 없음
  await expect(memberRow(zack, '송민재')).toContainText('비활성화됨');
  await expect(memberRow(zack, '배준혁')).toContainText('소유자');

  // 검색: 이메일·이름·표시 이름
  const search = zack.getByRole('searchbox', { name: '멤버 검색' });
  await search.fill('quinn@');
  await expect(rows(zack)).toHaveCount(1);
  await expect(rows(zack).first()).toContainText('안소율');
  await search.fill('유나'); // 표시 이름
  await expect(rows(zack)).toHaveCount(1);
  await expect(rows(zack).first()).toContainText('전유나');
  await search.fill('없는사람zz');
  await expect(zack.getByText('조건에 맞는 멤버가 없습니다.').first()).toBeVisible();
  await zack.getByRole('button', { name: '필터 초기화' }).click();
  await expect(search).toHaveValue('');
  await expect(rows(zack)).toHaveCount(5); // 필터 없는 목록은 이미 받은 페이지를 그대로 쓴다(캐시)

  // 역할 필터
  const roleSel = zack.getByRole('combobox', { name: '역할' });
  await roleSel.selectOption({ label: '소유자' });
  await expect(rows(zack)).toHaveCount(1);
  await expect(rows(zack).first()).toContainText('배준혁');
  await roleSel.selectOption({ label: '전체' });
  // 상태 필터
  const statusSel = zack.getByRole('combobox', { name: '상태' });
  await statusSel.selectOption({ label: '비활성화됨' });
  await expect(rows(zack)).toHaveCount(1);
  await expect(rows(zack).first()).toContainText('송민재');
  await statusSel.selectOption({ label: '활성' });
  await expect(zack.getByRole('button', { name: '더 보기' })).toBeVisible();
  await zack.getByRole('button', { name: '더 보기' }).click();
  await expect(rows(zack)).toHaveCount(4);
  await expect(memberTable(zack)).not.toContainText('송민재');
});

test('ADM-01 소유자는 관리자를 지정·해제하고(메뉴 뒤 포커스 유지), 관리자에게는 일반 멤버 역할 변경 메뉴가 없다(서버도 403)', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const [zack, paulPage] = await Promise.all([loginAs(browser, 'zack'), loginAs(browser, 'paul')]);
  const owner = apiOf(zack);
  const paul = apiOf(paulPage);
  const quinn = await apiOnly(browser, 'quinn');
  const ws = await testWorkspace(owner, [paul, quinn]);
  await openWorkspace(zack, ws, '/admin?tab=members');

  // 지정
  await memberMenuButton(zack, '우진').click();
  await zack.getByRole('menuitem', { name: '관리자로 지정' }).click();
  await expect(
    zack.getByRole('status').filter({ hasText: '우진님을 관리자로 지정했습니다.' }),
  ).toBeVisible();
  await expect(memberRow(zack, '우진')).toContainText('관리자');
  await expect(memberMenuButton(zack, '우진')).toBeFocused(); // 행 동작 뒤 포커스가 메뉴 버튼으로
  expect(
    (await owner.call('GET', `/workspaces/${ws.id}/members?q=paul`)).body.members[0].role,
  ).toBe('admin');

  // 관리자(paul) 화면: 일반 멤버(quinn)에게는 역할 변경 항목이 없고 비활성화만, 소유자 줄에는 메뉴가 없다
  await openWorkspace(paulPage, ws, '/admin?tab=members');
  await memberMenuButton(paulPage, '안소율').click();
  const menu = paulPage.getByRole('menu', { name: '안소율 관리' });
  await expect(menu.getByRole('menuitem', { name: '비활성화' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: '관리자로 지정' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: '관리자 해제' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: '소유권 이전…' })).toHaveCount(0);
  await paulPage.keyboard.press('Escape');
  await expect(memberMenuButton(paulPage, '배준혁')).toHaveCount(0);
  // 서버도 막는다
  expect(
    (await paul.call('PATCH', `/workspaces/${ws.id}/members/${quinn.userId}`, { role: 'admin' }))
      .status,
  ).toBe(403);

  // 해제 → paul 화면은 실시간으로 금지 화면이 된다 (member.role_changed)
  await memberMenuButton(zack, '우진').click();
  await zack.getByRole('menuitem', { name: '관리자 해제' }).click();
  await expect(
    zack.getByRole('status').filter({ hasText: '우진님의 관리자 역할을 해제했습니다.' }),
  ).toBeVisible();
  await expect(memberRow(zack, '우진')).not.toContainText('관리자');
  await expect(
    paulPage.getByRole('alert').filter({ hasText: '이 화면은 관리자와 소유자만 볼 수 있습니다.' }),
  ).toBeVisible();
});

test('ADM-01 소유권 이전: 비밀번호가 틀리면 입력란 오류(낭독)만 나고 로그아웃되지 않는다. 맞으면 대상이 소유자, 나는 관리자가 된다', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const [zack, paulPage] = await Promise.all([loginAs(browser, 'zack'), loginAs(browser, 'paul')]);
  const owner = apiOf(zack);
  const paul = apiOf(paulPage);
  const ws = await testWorkspace(owner, [paul]);
  await openWorkspace(zack, ws, '/admin?tab=members');
  await openWorkspace(paulPage, ws);

  await memberMenuButton(zack, '우진').click();
  await zack.getByRole('menuitem', { name: '소유권 이전…' }).click();
  const dlg = zack.getByRole('dialog', { name: '소유권 이전' });
  await expect(dlg).toContainText('우진님에게 이 워크스페이스의 소유권을 넘깁니다.');
  const pw = dlg.getByLabel('내 비밀번호');
  await expect(pw).toBeFocused();

  // 틀린 비밀번호 (Enter로 제출)
  await pw.fill('wrong-password-1');
  await zack.keyboard.press('Enter');
  await expect(pw).toHaveAttribute('aria-invalid', 'true');
  await expect(pw).toHaveAccessibleDescription(/비밀번호가 맞지 않습니다\. 다시 입력하세요\./);
  // 같은 문구를 alert로도 낭독한다 (Enter 제출은 포커스가 안 움직여 describedby만으로는 안 읽힌다)
  await expect(
    dlg.getByRole('alert').filter({ hasText: '비밀번호가 맞지 않습니다. 다시 입력하세요.' }),
  ).toHaveCount(1);
  await expect(pw).toBeFocused();
  await expect(pw).toHaveValue('');
  await expect(dlg).toBeVisible();
  await expect(zack).toHaveURL(new RegExp(`/w/${ws.id}/admin`));
  // 로그아웃되지 않았다 (세션 유지, 여전히 소유자)
  const still = await owner.call('GET', `/workspaces/${ws.id}`);
  expect(still.status).toBe(200);
  expect(still.body.role).toBe('owner');

  // 맞는 비밀번호
  await pw.fill(PASSWORD);
  await dlg.getByRole('button', { name: '소유권 이전' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(
    zack
      .getByRole('status')
      .filter({ hasText: '우진님에게 소유권을 넘겼습니다. 이제 나는 관리자입니다.' }),
  ).toBeVisible();
  await expect(memberRow(zack, '우진')).toContainText('소유자');
  await expect(memberRow(zack, '배준혁')).toContainText('관리자');
  const after = (await owner.call('GET', `/workspaces/${ws.id}`)).body;
  expect(after.role).toBe('admin');
  expect(after.workspace?.ownerId ?? after.ownerId).toBe(paul.userId);
  // 새 소유자 화면: 워크스페이스 메뉴에 관리 항목이 생긴다 (member.role_changed 실시간)
  const menu = await openWorkspaceMenu(paulPage, ws.name);
  await expect(menu.getByRole('menuitem', { name: '멤버 관리' })).toBeVisible();
  await paulPage.keyboard.press('Escape');
  // 워크스페이스마다 소유자는 1명
  const owners = (await paul.call('GET', `/workspaces/${ws.id}/members?role=owner`)).body.members;
  expect(owners.map((m: { user: { id: string } }) => m.user.id)).toEqual([paul.userId]);
});

test('ADM-01 일반 멤버에게는 관리 메뉴가 없고, 관리 화면 주소로 직접 들어가면 금지 화면(서버 403)', async ({
  browser,
}) => {
  const [zack, quinnPage] = await Promise.all([
    loginAs(browser, 'zack'),
    loginAs(browser, 'quinn'),
  ]);
  const quinn = apiOf(quinnPage);
  const ws = await testWorkspace(apiOf(zack), [quinn]);
  await openWorkspace(quinnPage, ws);
  const menu = await openWorkspaceMenu(quinnPage, ws.name);
  await expect(menu.getByRole('menuitem', { name: '워크스페이스 나가기' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: '워크스페이스 설정' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: '멤버 관리' })).toHaveCount(0);
  await quinnPage.keyboard.press('Escape');
  await quinnPage.goto(`/w/${ws.id}/admin?tab=members`);
  await expect(
    quinnPage.getByRole('alert').filter({ hasText: '이 화면은 관리자와 소유자만 볼 수 있습니다.' }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(quinnPage.getByRole('table')).toHaveCount(0);
  expect((await quinn.call('GET', `/workspaces/${ws.id}/members`)).status).toBe(403);
  expect((await quinn.call('PATCH', `/workspaces/${ws.id}`, { name: 'x' })).status).toBe(403);
});
