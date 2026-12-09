import {
  join,
  openWorkspace,
  openWorkspaceMenu,
  patchMember,
  railLink,
  testWorkspace,
} from './adm';
import { apiOf, expect, loginAs, messageRow, test, unique } from './helpers';

// WS-06 워크스페이스 나가기. 테스트마다 새 워크스페이스(zack 소유)

test.describe.configure({ timeout: 60_000 });

test('WS-06 소유자에게는 "나가기" 버튼 없이 소유권 이전 안내만 보이고(서버 409), 안내 버튼으로 멤버 관리로 간다', async ({
  browser,
}) => {
  const zack = await loginAs(browser, 'zack');
  const owner = apiOf(zack);
  const ws = await testWorkspace(owner);
  await openWorkspace(zack, ws);
  const menu = await openWorkspaceMenu(zack, ws.name);
  await menu.getByRole('menuitem', { name: '워크스페이스 나가기' }).click();
  const dlg = zack.getByRole('dialog', { name: `${ws.name} 워크스페이스에서 나갈까요?` });
  await expect(dlg).toContainText(
    '소유자는 나갈 수 없습니다. 먼저 멤버 관리에서 다른 멤버에게 소유권을 넘기세요.',
  );
  await expect(dlg.getByRole('button', { name: '나가기', exact: true })).toHaveCount(0);
  const r = await owner.call('POST', `/workspaces/${ws.id}/leave`);
  expect(r.status).toBe(409);
  expect(JSON.stringify(r.body)).toContain('OWNER_MUST_TRANSFER');
  await dlg.getByRole('button', { name: '멤버 관리로 이동' }).click();
  await expect(zack).toHaveURL(new RegExp(`/w/${ws.id}/admin\\?tab=members`));
  await expect(zack.getByRole('table', { name: /^멤버 목록/ })).toBeVisible();
});

test('WS-06 멤버가 나가면 다른 워크스페이스로 옮겨 안내하고, 남긴 메시지는 표식 없이 그대로 남는다. Q7 초대로 다시 들어오면 일반 멤버로 시작한다', async ({
  browser,
}) => {
  const [zack, paulPage] = await Promise.all([loginAs(browser, 'zack'), loginAs(browser, 'paul')]);
  const owner = apiOf(zack);
  const paul = apiOf(paulPage);
  const ws = await testWorkspace(owner, [paul]);
  await patchMember(owner, ws.id, paul.userId, { role: 'admin' }); // 나가기 전 관리자
  const text = unique('ws06 나가기 전 메시지');
  await paul.send(ws.id, ws.generalId, text);
  await openWorkspace(zack, ws, `/c/${ws.generalId}`);
  await expect(messageRow(zack, text)).toContainText('우진');

  await openWorkspace(paulPage, ws, `/c/${ws.generalId}`);
  const menu = await openWorkspaceMenu(paulPage, ws.name);
  await menu.getByRole('menuitem', { name: '워크스페이스 나가기' }).click();
  const dlg = paulPage.getByRole('dialog', { name: `${ws.name} 워크스페이스에서 나갈까요?` });
  await expect(dlg).toContainText('쓴 메시지와 파일은 그대로 남습니다.');
  await dlg.getByRole('button', { name: '나가기', exact: true }).click();
  await expect(paulPage).not.toHaveURL(new RegExp(ws.id), { timeout: 10_000 });
  await expect(
    paulPage.getByRole('status').filter({ hasText: `${ws.name} 워크스페이스에서 나갔습니다.` }),
  ).toBeVisible();
  await expect(railLink(paulPage, ws.name)).toHaveCount(0);
  expect((await paul.call('GET', `/workspaces/${ws.id}/bootstrap`)).status).toBeGreaterThanOrEqual(
    403,
  );

  // 남은 메시지: 이름 그대로, "(비활성화됨)" 표식 없음 (실시간·새로고침 뒤)
  await expect(messageRow(zack, text)).toContainText('우진');
  await expect(messageRow(zack, text)).not.toContainText('비활성화됨');
  await zack.reload();
  await expect(messageRow(zack, text)).toContainText('우진', { timeout: 15_000 });
  await expect(messageRow(zack, text)).not.toContainText('비활성화됨');
  // 관리 화면: 나간 멤버는 기본 목록에서 빠지고 "나감" 필터로 본다
  const left = (await owner.call('GET', `/workspaces/${ws.id}/members?status=left`)).body.members;
  expect(left.map((m: { user: { id: string } }) => m.user.id)).toEqual([paul.userId]);

  // Q7: 다시 초대로 들어오면 일반 멤버
  await join(paul, ws.token);
  const back = (await owner.call('GET', `/workspaces/${ws.id}/members?q=paul`)).body.members[0];
  expect(back).toMatchObject({ role: 'member', status: 'active' });
  await openWorkspace(paulPage, ws, `/c/${ws.generalId}`);
  await expect(messageRow(paulPage, text)).toBeVisible();
  const again = await openWorkspaceMenu(paulPage, ws.name);
  await expect(again.getByRole('menuitem', { name: '멤버 관리' })).toHaveCount(0);
});
