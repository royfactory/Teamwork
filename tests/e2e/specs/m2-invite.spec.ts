import { request, type Page } from '@playwright/test';
import { apiOf, expect, loginAs, rail, sidebar, test } from './helpers';

const MAILPIT = process.env.WEAVE_E2E_MAILPIT_URL ?? 'http://localhost:8025';

/** zack이 새 워크스페이스를 만든다 (테스트마다 새로: 초대한 사람이 다음 실행에서 이미 멤버가 되지 않게) */
async function freshWorkspace(page: Page) {
  const tag = Date.now().toString(36);
  const r = await apiOf(page).call('POST', '/workspaces', {
    name: `QA 초대 ${tag}`,
    slug: `qa-inv-${tag}`,
  });
  expect(r.status).toBe(201);
  return r.body.workspace as { id: string; name: string };
}

/** Mailpit에서 받는 사람·워크스페이스 이름으로 초대 메일을 찾아 /invite/:token 링크를 꺼낸다 */
async function inviteLinkFromMail(to: string, workspaceName: string) {
  const api = await request.newContext({ baseURL: MAILPIT });
  try {
    for (let i = 0; i < 40; i++) {
      const list = await (
        await api.get(`/api/v1/search?query=${encodeURIComponent(`to:${to}`)}&limit=20`)
      ).json();
      for (const m of list.messages ?? []) {
        const full = await (await api.get(`/api/v1/message/${m.ID}`)).json();
        const body = `${full.Text ?? ''}\n${full.HTML ?? ''}`;
        const link = /https?:\/\/[^\s"'<>]+\/invite\/[A-Za-z0-9_-]+/.exec(body)?.[0];
        if (link && body.includes(workspaceName.replace(/\s+/g, ' ').slice(0, 6)))
          return { link, subject: m.Subject as string };
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`invite mail to ${to} not found`);
  } finally {
    await api.dispose();
  }
}

test('WS-03 이메일 초대: 여러 이메일을 한 번에 넣고, 받은 사람이 메일 링크로 참여하면 #general에 자동으로 들어간다', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const zack = await loginAs(browser, 'zack');
  const ws = await freshWorkspace(zack);
  await zack.goto(`/w/${ws.id}`);
  await expect(sidebar(zack).getByRole('heading', { level: 1 })).toHaveText(ws.name, {
    timeout: 15_000,
  });
  await sidebar(zack).getByRole('button', { name: '팀원 초대' }).click();
  const dlg = zack.getByRole('dialog', { name: '팀원 초대' });
  const emails = dlg.getByRole('textbox', { name: '이메일 주소' });
  // 허용 도메인 밖이면 거절
  await emails.fill('outsider@example.com');
  await dlg.getByRole('button', { name: '초대 보내기' }).click();
  await expect(dlg.getByRole('alert')).toContainText('회사 이메일 도메인만 초대할 수 있습니다');
  // 여러 개를 한 번에 (쉼표·공백·줄바꿈)
  await emails.fill('noah@sae-a.test, olivia@sae-a.test\nzack@sae-a.test');
  await dlg.getByRole('button', { name: '초대 보내기' }).click();
  await expect(dlg.getByRole('status')).toContainText('2명을 초대했습니다.');
  await expect(dlg.getByRole('status')).toContainText('1명은 이미 멤버라 건너뛰었습니다.');
  const { link } = await inviteLinkFromMail('noah@sae-a.test', ws.name);
  // 메일 링크는 7일 동안 유효하다
  const token = link.split('/invite/')[1]!;
  const preview = (await apiOf(zack).call('GET', `/invites/${token}`)).body;
  const days = (new Date(preview.expiresAt).getTime() - Date.now()) / 86_400_000;
  expect(days).toBeGreaterThan(6.99);
  expect(days).toBeLessThanOrEqual(7);
  // 받은 사람이 링크를 연다
  const noah = await loginAs(browser, 'noah', { path: `/invite/${token}` });
  await expect(noah.getByRole('heading', { name: '워크스페이스 초대' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(noah.getByText(ws.name)).toBeVisible();
  await noah.getByRole('button', { name: '참여하기' }).click();
  await expect(noah.getByRole('heading', { level: 2, name: 'general' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(sidebar(noah).getByRole('heading', { level: 1 })).toHaveText(ws.name);
  await expect(rail(noah).getByRole('link', { name: new RegExp(`^${ws.name}`) })).toBeVisible();
  // 같은 링크를 다시 열면 이미 멤버라고 알리고 "워크스페이스 열기"
  await noah.goto(`/invite/${token}`);
  await expect(noah.getByText('이미 이 워크스페이스의 멤버입니다.')).toBeVisible({
    timeout: 15_000,
  });
  await noah.getByRole('button', { name: '워크스페이스 열기' }).click();
  await expect(sidebar(noah).getByRole('heading', { level: 1 })).toHaveText(ws.name, {
    timeout: 15_000,
  });
});

test('WS-03 초대 링크: 만료 기간과 최대 사용 횟수를 정해 만들고, 다 쓰면 더 쓸 수 없으며, 언제든 확인을 거쳐 폐기할 수 있다', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const zack = await loginAs(browser, 'zack', {
    context: { permissions: ['clipboard-read', 'clipboard-write'] },
  });
  const ws = await freshWorkspace(zack);
  await zack.goto(`/w/${ws.id}`);
  await expect(sidebar(zack).getByRole('heading', { level: 1 })).toHaveText(ws.name, {
    timeout: 15_000,
  });
  await sidebar(zack).getByRole('button', { name: '팀원 초대' }).click();
  const dlg = zack.getByRole('dialog', { name: '팀원 초대' });
  const expiry = dlg.getByRole('combobox', { name: '만료' });
  await expect(expiry.locator('option')).toHaveText(['1일', '7일', '30일', '만료 없음']);
  await expiry.selectOption({ label: '1일' });
  await dlg
    .getByRole('spinbutton', { name: '최대 사용 횟수' })
    .or(dlg.getByRole('textbox', { name: '최대 사용 횟수' }))
    .fill('1');
  await dlg.getByRole('button', { name: '링크 만들기' }).click();
  await expect(dlg.getByText('0/1회 사용')).toBeVisible();
  await expect(dlg.getByText(/만료/).first()).toBeVisible();
  const copy = dlg.getByRole('button', { name: /^링크 복사: …/ });
  await copy.first().click();
  await expect(dlg.getByRole('status')).toHaveText('링크를 복사했습니다');
  const url = await zack.evaluate(() => navigator.clipboard.readText());
  expect(url).toMatch(/\/invite\/[A-Za-z0-9_-]+$/);
  const token = url.split('/invite/')[1]!;
  // 만료 1일
  const p = (await apiOf(zack).call('GET', `/invites/${token}`)).body;
  const hours = (new Date(p.expiresAt).getTime() - Date.now()) / 3_600_000;
  expect(hours).toBeGreaterThan(23.9);
  expect(hours).toBeLessThanOrEqual(24);
  // 첫 사람은 들어오고, 두 번째 사람은 막힌다 (최대 1회)
  const olivia = await loginAs(browser, 'olivia', { path: `/invite/${token}` });
  await olivia.getByRole('button', { name: '참여하기' }).click();
  await expect(olivia.getByRole('heading', { level: 2, name: 'general' })).toBeVisible({
    timeout: 15_000,
  });
  const quinn = await loginAs(browser, 'quinn', { path: `/invite/${token}` });
  await expect(
    quinn.getByRole('alert').or(quinn.getByRole('button', { name: '참여하기' })),
  ).toBeVisible({ timeout: 15_000 });
  if (await quinn.getByRole('button', { name: '참여하기' }).isVisible())
    await quinn.getByRole('button', { name: '참여하기' }).click();
  await expect(quinn.getByRole('alert')).toBeVisible();
  await expect(quinn.getByRole('heading', { level: 2, name: 'general' })).toHaveCount(0);
  // 폐기: 확인 대화상자
  await dlg.getByRole('button', { name: '링크 만들기' }).click();
  // 다 쓴 링크는 폐기 버튼이 없고, 새 링크는 있다
  await expect(dlg.getByRole('button', { name: /^링크 폐기: …/ }).first()).toBeVisible();
  const newestCopy = dlg.getByRole('button', { name: /^링크 복사: …/ }).first();
  await newestCopy.click();
  const url2 = await zack.evaluate(() => navigator.clipboard.readText());
  const suffix = url2.slice(-6);
  await dlg.getByRole('button', { name: `링크 폐기: …${suffix}` }).click();
  const confirm = zack.getByRole('dialog', { name: '이 초대 링크를 폐기할까요?' });
  await confirm.getByRole('button', { name: '취소' }).click();
  await expect(dlg.getByRole('button', { name: `링크 폐기: …${suffix}` })).toBeVisible();
  await dlg.getByRole('button', { name: `링크 폐기: …${suffix}` }).click();
  await confirm.getByRole('button', { name: /폐기/ }).click();
  await expect(dlg.getByRole('status')).toHaveText('링크를 폐기했습니다');
  await expect(dlg.getByRole('button', { name: `링크 폐기: …${suffix}` })).toHaveCount(0);
  const paul = await loginAs(browser, 'paul', { path: `/invite/${url2.split('/invite/')[1]}` });
  await expect(paul.getByRole('alert')).toBeVisible({ timeout: 15_000 });
  await expect(paul.getByRole('button', { name: '참여하기' })).toHaveCount(0);
});

test('WS-01 워크스페이스를 만든 다음 단계로 "팀원 초대" 화면을 보여주고, 건너뛸 수 있다', async ({
  browser,
}) => {
  const zack = await loginAs(browser, 'zack');
  const tag = Date.now().toString(36);
  await rail(zack).getByRole('button', { name: '워크스페이스 만들기' }).click();
  const create = zack.getByRole('dialog', { name: '워크스페이스 만들기' });
  await create.getByRole('textbox', { name: '이름' }).fill(`QA 생성 ${tag}`);
  await create.getByRole('textbox', { name: '주소' }).fill(`qa-new-${tag}`);
  await create.getByRole('button', { name: '만들기' }).click();
  const invite = zack.getByRole('dialog', { name: '팀원 초대' });
  await expect(invite).toBeVisible();
  await expect(invite).toContainText('팀원을 초대해 함께 시작하세요.');
  await expect(invite.getByRole('textbox', { name: '이메일 주소' })).toBeVisible();
  await invite.getByRole('button', { name: '건너뛰기' }).click();
  await expect(invite).toHaveCount(0);
  await expect(sidebar(zack).getByRole('heading', { level: 1 })).toHaveText(`QA 생성 ${tag}`);
  await expect(zack.getByRole('heading', { level: 2, name: 'general' })).toBeVisible();
});

test('WS-03 미가입자는 가입 후 바로 참여한다', async () => {
  test.skip(true, '작성 못 함 — 의존성(AUTH-01 가입은 `보류`, Entra 연결 시 결정)');
});
