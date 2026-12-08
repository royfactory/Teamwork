import {
  composer,
  expect,
  loginAs,
  messageLog,
  openChannel,
  PASSWORD,
  sendMessage,
  test,
  unique,
} from './helpers';

test('AUTH-02 잘못된 비밀번호는 거절하고, 더미 계정으로 로그인하면 #general이 열린다', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('이메일').fill('alice@sae-a.test');
  await page.getByLabel('비밀번호').fill('wrong');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.getByText('이메일 또는 비밀번호가 올바르지 않습니다.')).toBeVisible();
  await page.getByLabel('비밀번호').fill(PASSWORD);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'general' })).toBeVisible();
  // 새로고침해도 Refresh 쿠키로 세션이 유지된다
  await page.reload();
  await expect(page.getByRole('heading', { level: 2, name: 'general' })).toBeVisible();
});

test('MSG-01 보낸 메시지가 다른 사용자 화면에 실시간으로 나타난다', async ({ browser }) => {
  const [alice, bob] = await Promise.all([loginAs(browser, 'alice'), loginAs(browser, 'bob')]);
  const text = unique('실시간 확인');
  await sendMessage(alice, text);
  await expect(messageLog(alice).getByText(text)).toBeVisible();
  await expect(messageLog(bob).getByText(text)).toBeVisible({ timeout: 3_000 });
  await expect(composer(alice)).toHaveText(''); // 보내면 입력창이 비워진다
});

test('NOTI-01 다른 채널을 보고 있으면 새 메시지가 온 채널이 안 읽음(굵게)으로 바뀌고, 열면 읽음 처리된다', async ({
  browser,
}) => {
  const [alice, bob] = await Promise.all([loginAs(browser, 'alice'), loginAs(browser, 'bob')]);
  // 읽음 처리는 창에 포커스가 있을 때만 한다 (NOTI-01). bob 창을 앞으로 가져온다
  await bob.bringToFront();
  const sidebar = bob.getByRole('complementary', { name: '대화방 목록' });
  const general = sidebar.getByRole('link', { name: 'general', exact: true });
  // 보고 있는 #general은 (앞선 테스트에서 쌓인 메시지까지) 읽음 처리된다
  await expect(general).toHaveAttribute('data-unread', 'false');
  await openChannel(bob, 'random');
  await expect(general).toHaveAttribute('data-unread', 'false');
  await expect(general).not.toHaveClass(/font-bold/);
  await sendMessage(alice, unique('안 읽음 확인'));
  await expect(general).toHaveAttribute('data-unread', 'true', { timeout: 3_000 });
  await expect(general).toHaveClass(/font-bold/); // 색이 아니라 굵기로도 구분한다
  await general.click();
  await expect(bob.getByRole('separator', { name: '새 메시지' })).toBeVisible();
  await expect(general).toHaveAttribute('data-unread', 'false');
  await openChannel(bob, 'random');
  await expect(general).toHaveAttribute('data-unread', 'false');
});

test('MSG-01 한글 IME로 조합하는 중에 누른 Enter로는 전송되지 않는다', async ({ browser }) => {
  const alice = await loginAs(browser, 'alice');
  await composer(alice).click();
  const cdp = await alice.context().newCDPSession(alice);
  await cdp.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
  await alice.keyboard.press('Enter');
  await cdp.send('Input.insertText', { text: '한글' });
  await expect(composer(alice)).toContainText('한글');
  // 조합이 끝난 뒤의 Enter는 전송한다
  await alice.keyboard.press('Enter');
  await expect(composer(alice)).toHaveText('');
});

test('MSG-02 Markdown 입력 규칙으로 서식이 적용되고, 받는 쪽에도 같은 서식으로 보인다', async ({
  browser,
}) => {
  const [alice, bob] = await Promise.all([loginAs(browser, 'alice'), loginAs(browser, 'bob')]);
  const word = unique('굵은글씨').replace(' ', '');
  await composer(alice).click();
  await alice.keyboard.type(`**${word}** `);
  await alice.keyboard.type('보통');
  await alice.keyboard.press('Enter');
  await expect(messageLog(bob).locator('strong', { hasText: word })).toBeVisible({
    timeout: 3_000,
  });
});

test('MSG-05 내 메시지를 편집하면 "(편집됨)"이 붙고, MSG-06 삭제하면 목록에서 사라진다', async ({
  browser,
}) => {
  const [alice, bob] = await Promise.all([loginAs(browser, 'alice'), loginAs(browser, 'bob')]);
  const text = unique('편집 전');
  await sendMessage(alice, text);
  const row = messageLog(alice).locator('[data-seq]', { hasText: text });
  await expect(row).toBeVisible();
  // ↑ 키: 마지막 내 메시지 편집 (MSG-05)
  await composer(alice).click();
  await alice.keyboard.press('ArrowUp');
  const editor = alice.getByRole('textbox', { name: '메시지 편집' });
  await expect(editor).toBeVisible();
  await alice.keyboard.press('ControlOrMeta+a');
  await alice.keyboard.type(`${text} 편집 후`);
  await alice.keyboard.press('Enter');
  await expect(messageLog(bob).getByText(`${text} 편집 후`)).toBeVisible({ timeout: 3_000 });
  await expect(
    messageLog(bob)
      .locator('[data-seq]', { hasText: `${text} 편집 후` })
      .getByText('(편집됨)'),
  ).toBeVisible();

  const edited = messageLog(alice).locator('[data-seq]', { hasText: `${text} 편집 후` });
  await edited.hover();
  await edited.getByRole('button', { name: '삭제' }).click();
  await alice
    .getByRole('dialog', { name: '메시지를 삭제할까요?' })
    .getByRole('button', { name: '삭제' })
    .click();
  await expect(messageLog(alice).getByText(`${text} 편집 후`)).toHaveCount(0);
  await expect(messageLog(bob).getByText(`${text} 편집 후`)).toHaveCount(0, { timeout: 3_000 });
});

test('CH-01 채널을 만들면 이름이 정규화되고, CH-06 DM을 열어 메시지를 주고받는다', async ({
  browser,
}) => {
  const [alice, bob] = await Promise.all([loginAs(browser, 'alice'), loginAs(browser, 'bob')]);
  const raw = `E2E 채널 ${Date.now().toString(36)}`;
  const expected = raw.toLowerCase().replace(/\s+/g, '-');
  await alice.getByRole('button', { name: '채널 만들기' }).click();
  const dialog = alice.getByRole('dialog', { name: '채널 만들기' });
  await dialog.getByLabel('이름').fill(raw);
  await expect(dialog.getByText(`→ #${expected}`)).toBeVisible();
  await dialog.getByRole('button', { name: '만들기' }).click();
  await expect(alice.getByRole('heading', { level: 2, name: expected })).toBeVisible();
  // CH-01 만든 직후 멤버 추가 단계가 나온다. 여기서는 건너뛴다
  await alice
    .getByRole('dialog', { name: `#${expected}에 멤버 추가` })
    .getByRole('button', { name: '건너뛰기' })
    .click();

  // "↓ 새 메시지 N개" 버튼과 구분한다
  await alice.getByRole('button', { name: '새 메시지', exact: true }).click();
  const dm = alice.getByRole('dialog', { name: '새 메시지' });
  await dm.getByRole('textbox', { name: '이름으로 찾기' }).fill('이민준');
  await dm.getByRole('option', { name: /이민준/ }).click();
  await dm.getByRole('button', { name: '대화 시작' }).click();
  await expect(alice.getByRole('heading', { level: 2, name: '이민준' })).toBeVisible();
  const text = unique('DM 안녕');
  await sendMessage(alice, text);
  // bob 사이드바에 DM이 나타나고(안 읽음) 열면 메시지가 보인다
  const bobDm = bob
    .getByRole('complementary', { name: '대화방 목록' })
    .getByRole('link', { name: /^지은(?!,)/ }); // 그룹 DM("지은, …")은 제외. 안 읽음이면 이름 뒤에 뱃지 문구가 붙는다
  await expect(bobDm).toBeVisible({ timeout: 3_000 });
  await bobDm.click();
  await expect(messageLog(bob).getByText(text)).toBeVisible();
});

test('RT-04 연결이 끊기면 "연결 중…"을 보여주고, RT-03 다시 연결되면 끊긴 동안의 메시지를 받는다', async ({
  browser,
}) => {
  const [alice, bob] = await Promise.all([loginAs(browser, 'alice'), loginAs(browser, 'bob')]);
  // 오프라인으로 바꿔 재연결(티켓 요청)이 실패하게 한 뒤, 열려 있던 WebSocket을 끊는다
  await bob.context().setOffline(true);
  await bob.evaluate(() =>
    (window as unknown as { __weaveRealtime: { drop(): void } }).__weaveRealtime.drop(),
  );
  await expect(bob.getByRole('status').filter({ hasText: '연결 중' })).toBeVisible();
  const text = unique('끊긴 동안');
  await sendMessage(alice, text);
  // 서버가 확정한 뒤(alice 화면에서 "전송 중"이 풀린 뒤)에도 끊긴 bob은 받지 못한다
  await expect(messageLog(alice).locator('[data-seq]', { hasText: text })).toBeVisible();
  await expect(messageLog(bob).getByText(text)).toHaveCount(0);
  await bob.context().setOffline(false);
  await expect(messageLog(bob).getByText(text)).toBeVisible({ timeout: 15_000 });
  await expect(bob.getByRole('status').filter({ hasText: '연결 중' })).toHaveCount(0);
});
