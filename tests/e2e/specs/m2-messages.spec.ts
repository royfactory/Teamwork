import type { Browser, Page } from '@playwright/test';
import {
  apiLogin,
  apiOf,
  composer,
  createChannel,
  docOf,
  expect,
  loginAs,
  mentionUser,
  messageLog,
  messageRow,
  newContext,
  sidebar,
  sql,
  test,
  threadLog,
  threadPanel,
  unique,
  uniqueName,
  userIds,
} from './helpers';

const heading = (page: Page, name: string | RegExp) =>
  page.getByRole('heading', { level: 2, name });
async function openUrl(page: Page, wid: string, cid: string, name: string | RegExp) {
  await page.goto(`/w/${wid}/c/${cid}`);
  await expect(heading(page, name)).toBeVisible({ timeout: 15_000 });
}
/** alice가 만든 채널에 members(handle)를 넣고, 페이지들이 그 채널을 연다 */
async function room(browser: Browser, prefix: string, handles: string[]) {
  const pages = await Promise.all(handles.map((h) => loginAs(browser, h)));
  const api = apiOf(pages[0]!);
  const wid = api.ws('sae-a').id;
  const ids = await userIds(api, wid, handles.slice(1));
  const c = await createChannel(api, wid, uniqueName(prefix), ids);
  for (const p of pages) await openUrl(p, wid, c.id, c.name);
  return { pages, api, wid, c };
}
const suggestions = (page: Page, name: '사람 제안' | '채널 제안' | '이모지 제안') =>
  page.getByRole('listbox', { name });

// ───────────────────────────── MSG-03 멘션
test('MSG-03 @를 입력하면 사람 자동완성이 뜨고, 대화방 멤버가 먼저 나오며 이름·표시 이름으로 찾는다', async ({
  browser,
}) => {
  const { pages, api, wid, c } = await room(browser, 'qa-mention-ac', ['alice', 'bob', 'carol']);
  const [alice] = pages as [Page];
  const carol = apiOf(pages[2]!);
  const nick = `qa별명${Date.now().toString(36)}`;
  await carol.call('PATCH', '/me', { displayName: nick });
  try {
    await alice.reload();
    await expect(composer(alice)).toBeVisible({ timeout: 15_000 });
    await composer(alice).click();
    await alice.keyboard.type('@');
    const list = suggestions(alice, '사람 제안');
    await expect(list).toBeVisible();
    const options = list.getByRole('option');
    // 멤버(이민준, 별명)가 멤버 아닌 사람보다 먼저
    const texts = await options.allTextContents();
    const firstNonMember = texts.findIndex((t) => t.includes('멤버 아님'));
    const memberIdx = texts.findIndex((t) => t.includes('이민준'));
    expect(memberIdx).toBeGreaterThanOrEqual(0);
    if (firstNonMember >= 0) expect(memberIdx).toBeLessThan(firstNonMember);
    // 표시 이름으로 찾는다
    await alice.keyboard.type(nick.slice(0, 6));
    await expect(options.first()).toContainText(nick);
    // 이름으로 찾는다 (멤버 아님 표시)
    for (let i = 0; i < 6; i++) await alice.keyboard.press('Backspace');
    await alice.keyboard.type('노은찬');
    await expect(options.first()).toContainText('노은찬');
    await expect(options.first()).toContainText('멤버 아님');
    await alice.keyboard.press('Escape');
    // 고르면 멘션이 들어가고, 받는 쪽에서는 @이름으로 보인다
    await composer(alice).clear();
    await alice.keyboard.type('@');
    await alice.keyboard.type(nick.slice(0, 6));
    await alice.keyboard.press('Enter');
    await alice.keyboard.type(' 확인 부탁');
    await alice.keyboard.press('Enter');
    await expect(messageLog(alice).getByText(`@${nick}`)).toBeVisible();
    const msgs = (await api.call('GET', `/workspaces/${wid}/channels/${c.id}/messages`)).body;
    expect(JSON.stringify(msgs.messages.at(-1).contentJson)).toContain(carol.userId);
  } finally {
    await carol.call('PATCH', '/me', { displayName: null });
  }
});

test('MSG-03 나를 멘션한 메시지는 배경색으로 강조하고, 멘션된 사람이 이름을 바꾸면 메시지에도 바뀐 이름이 보인다', async ({
  browser,
}) => {
  const { pages, wid, c } = await room(browser, 'qa-mention-hl', ['alice', 'carol']);
  const [alice, carolPage] = pages as [Page, Page];
  const carol = apiOf(carolPage);
  const m = await apiOf(alice).sendDoc(
    wid,
    c.id,
    docOf(mentionUser(carol.userId), ' 이것 좀 봐 주세요'),
  );
  const mine = carolPage.locator(`#msg-${m.id} [data-message-row]`);
  await expect(mine).toHaveAttribute('data-mentioned', 'true', { timeout: 3_000 });
  const plain = await apiOf(alice).send(wid, c.id, unique('멘션 없음'));
  const other = carolPage.locator(`#msg-${plain.id} [data-message-row]`);
  await expect(other).toBeVisible();
  const bg = (l: typeof mine) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await bg(mine)).not.toBe(await bg(other));
  await expect(alice.locator(`#msg-${m.id} [data-message-row]`)).not.toHaveAttribute(
    'data-mentioned',
    'true',
  );
  // 이름 변경 → ID로 그리므로 바로 바뀐다
  const nick = `새이름${Date.now().toString(36)}`;
  try {
    await carol.call('PATCH', '/me', { displayName: nick });
    await expect(alice.locator(`#msg-${m.id}`).getByText(`@${nick}`)).toBeVisible({
      timeout: 3_000,
    });
  } finally {
    await carol.call('PATCH', '/me', { displayName: null });
  }
});

test('MSG-03 대화방 멤버가 아닌 사람을 멘션하면 "OOO님은 이 채널의 멤버가 아닙니다. [초대하기]"를 보여준다', async ({
  browser,
}) => {
  const { pages, api, wid, c } = await room(browser, 'qa-mention-nm', ['alice']);
  const [alice] = pages as [Page];
  await composer(alice).click();
  await alice.keyboard.type('@노은찬');
  await expect(suggestions(alice, '사람 제안').getByRole('option').first()).toContainText('노은찬');
  await alice.keyboard.press('Enter');
  const notice = alice.getByRole('status').filter({ hasText: '이 채널의 멤버가 아닙니다.' });
  await expect(notice).toContainText(/님은 이 채널의 멤버가 아닙니다\./);
  await notice.getByRole('button', { name: '초대하기' }).click();
  await expect(alice.getByRole('status').filter({ hasText: '채널에 추가했습니다' })).toBeVisible();
  const [danId] = await userIds(api, wid, ['dan']);
  const members = (await api.call('GET', `/workspaces/${wid}/channels/${c.id}/members`)).body;
  expect(members.map((m: { userId: string }) => m.userId)).toContain(danId);
});

test('MSG-03 @channel·@here를 제안하고, 멤버가 50명이 넘는 채널에서는 "N명에게 알림이 갑니다" 확인을 띄운다', async ({
  browser,
}) => {
  const { pages, wid, c } = await room(browser, 'qa-broadcast', ['alice', 'bob']);
  const [alice] = pages as [Page];
  await composer(alice).click();
  await alice.keyboard.type('@cha');
  const opt = suggestions(alice, '사람 제안').getByRole('option').first();
  await expect(opt).toContainText('channel');
  await expect(opt).toContainText('채널의 모든 멤버에게 알림');
  await alice.keyboard.press('Escape');
  await composer(alice).clear();
  // 50명 이하: 확인 없이 보낸다
  await alice.keyboard.type('@here');
  await expect(suggestions(alice, '사람 제안').getByRole('option').first()).toContainText(
    '지금 접속 중인 멤버에게 알림',
  );
  await alice.keyboard.press('Enter');
  await alice.keyboard.type(' 작은 채널');
  await alice.keyboard.press('Enter');
  await expect(messageLog(alice).getByText('작은 채널')).toBeVisible();
  await expect(alice.getByRole('dialog', { name: /명에게 알림이 갑니다/ })).toHaveCount(0);
  // 시드는 30명뿐이라 멤버 수(표시용 카운터)만 51로 올려 문턱을 넘긴다
  sql(`UPDATE channels SET member_count = 51 WHERE id = '${c.id}'`);
  try {
    await alice.reload();
    await expect(composer(alice)).toBeVisible({ timeout: 15_000 });
    await composer(alice).click();
    await alice.keyboard.type('@chan');
    await alice.keyboard.press('Enter');
    await alice.keyboard.type(' 큰 채널');
    await alice.keyboard.press('Enter');
    const confirm = alice.getByRole('dialog', { name: '51명에게 알림이 갑니다' });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: '취소' }).click();
    await expect(messageLog(alice).getByText('큰 채널')).toHaveCount(0);
    await composer(alice).click();
    await alice.keyboard.press('Enter');
    await confirm.getByRole('button', { name: '보내기' }).click();
    await expect(messageLog(alice).getByText('큰 채널')).toBeVisible();
  } finally {
    // 실제 멤버 수로 되돌린다 (채널 브라우저 멤버 수순 정렬에 영향을 주지 않게)
    sql(
      `UPDATE channels SET member_count = (SELECT count(*) FROM channel_members m WHERE m.channel_id = '${c.id}' AND m.left_at IS NULL) WHERE id = '${c.id}'`,
    );
  }
  void wid;
});

// ───────────────────────────── MSG-04
test('MSG-04 #을 입력하면 채널 자동완성이 뜨고 고른 채널은 링크가 된다. 접근 권한이 없는 비공개 채널 링크는 "비공개 채널"로 보인다', async ({
  browser,
}) => {
  const { pages, api, wid, c } = await room(browser, 'qa-chlink', ['alice', 'bob']);
  const [alice, bob] = pages as [Page, Page];
  const secret = await createChannel(api, wid, uniqueName('qa-secret'), [], 'private');
  await alice.reload();
  await expect(composer(alice)).toBeVisible({ timeout: 15_000 });
  await composer(alice).click();
  await alice.keyboard.type(`#${secret.name}`);
  const list = suggestions(alice, '채널 제안');
  await expect(list.getByRole('option').first()).toContainText(secret.name);
  await alice.keyboard.press('Enter');
  await alice.keyboard.type(' 그리고 #rand');
  await expect(list.getByRole('option').first()).toContainText('random');
  await alice.keyboard.press('Enter');
  await alice.keyboard.press('Enter');
  // 보낸 사람(멤버): 비공개 채널 이름이 링크로
  const chLink = (p: Page, name: string) => messageLog(p).getByRole('link', { name });
  await expect(chLink(alice, `#${secret.name}`)).toBeVisible();
  // 비멤버 bob: "비공개 채널", 공개 채널은 링크
  await expect(messageLog(bob).getByText('#비공개 채널')).toBeVisible({ timeout: 3_000 });
  await expect(messageLog(bob).getByText(secret.name)).toHaveCount(0);
  const rnd = chLink(bob, '#random');
  await rnd.click();
  await expect(heading(bob, 'random')).toBeVisible();
  void c;
});

test('MSG-04 :과 두 글자 이상을 입력하면 이모지 자동완성이 뜨고, 본문의 :smile: 문법은 이모지로 보인다', async ({
  browser,
}) => {
  const { pages, wid, c } = await room(browser, 'qa-emoji-ac', ['alice', 'bob']);
  const [alice, bob] = pages as [Page, Page];
  await composer(alice).click();
  await alice.keyboard.type(':t');
  await expect(suggestions(alice, '이모지 제안')).toHaveCount(0); // 한 글자는 아직
  await alice.keyboard.type('a');
  const list = suggestions(alice, '이모지 제안');
  await expect(list.getByRole('option').first()).toBeVisible();
  await expect(list.getByRole('option', { name: /:tada:/ })).toBeVisible();
  await list.getByRole('option', { name: /:tada:/ }).click();
  await alice.keyboard.type(' 축하');
  await alice.keyboard.press('Enter');
  await expect(messageRow(bob, '축하')).toContainText('🎉', { timeout: 3_000 });
  // 본문에 :smile: 문법으로 온 이모지 노드도 이모지로 그린다
  await apiOf(alice).sendDoc(
    wid,
    c.id,
    docOf('웃음 ', { type: 'emoji', attrs: { name: 'smile' } }, ' 끝'),
  );
  await expect(messageRow(bob, '웃음')).toContainText('😄', { timeout: 3_000 });
  await expect(messageRow(bob, '웃음')).not.toContainText(':smile:');
});

test('MSG-04 입력창의 이모지 선택기 버튼으로 이모지를 넣는다', async ({ browser }) => {
  const { pages } = await room(browser, 'qa-emoji-btn', ['alice', 'bob']);
  const [alice, bob] = pages as [Page, Page];
  await composer(alice).click();
  await alice.keyboard.type('하트 ');
  await alice
    .getByRole('toolbar', { name: '서식' })
    .getByRole('button', { name: '이모지' })
    .click();
  const search = alice.getByRole('searchbox', { name: '이모지 검색' });
  await expect(search).toBeFocused();
  await search.fill('heart');
  const first = alice
    .getByRole('group')
    .filter({ has: alice.getByRole('button') })
    .last();
  await first.getByRole('button').first().click();
  await expect(search).toHaveCount(0);
  await composer(alice).click();
  await alice.keyboard.press('End');
  await alice.keyboard.press('Enter');
  // "heart" 검색의 첫 결과(🥰 등)가 들어간다
  await expect(messageRow(bob, '하트')).toContainText(/하트\s*\p{Extended_Pictographic}/u, {
    timeout: 3_000,
  });
});

// ───────────────────────────── MSG-07 리액션
test('MSG-07 툴바와 이모지 선택기로 리액션을 추가하고, 다시 누르면 취소되며, 개수·내 리액션 강조가 실시간으로 동기화된다', async ({
  browser,
}) => {
  const { pages, wid, c } = await room(browser, 'qa-react', ['alice', 'bob']);
  const [alice, bob] = pages as [Page, Page];
  const m = await apiOf(bob).send(wid, c.id, unique('리액션 대상'));
  const rowA = alice.locator(`#msg-${m.id}`);
  const rowB = bob.locator(`#msg-${m.id}`);
  await rowA.hover();
  await rowA.getByRole('button', { name: ':thumbsup:(으)로 반응' }).click();
  const chipA = rowA.getByRole('button', { name: /^:thumbsup: 1명, 나도 누름$/ });
  await expect(chipA).toHaveAttribute('aria-pressed', 'true');
  const chipB = rowB.getByRole('button', { name: /^:thumbsup: 1명$/ });
  await expect(chipB).toHaveAttribute('aria-pressed', 'false', { timeout: 3_000 });
  await chipB.click();
  await expect(rowB.getByRole('button', { name: ':thumbsup: 2명, 나도 누름' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(rowA.getByRole('button', { name: ':thumbsup: 2명, 나도 누름' })).toBeVisible({
    timeout: 3_000,
  });
  // 같은 이모지를 다시 누르면 취소
  await rowA.getByRole('button', { name: ':thumbsup: 2명, 나도 누름' }).click();
  await expect(rowA.getByRole('button', { name: ':thumbsup: 1명' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(rowB.getByRole('button', { name: ':thumbsup: 1명, 나도 누름' })).toBeVisible({
    timeout: 3_000,
  });
  // 선택기로 추가
  await rowA.hover();
  await rowA
    .getByRole('toolbar', { name: '메시지 작업' })
    .getByRole('button', { name: '리액션 추가' })
    .click();
  const search = alice.getByRole('searchbox', { name: '이모지 검색' });
  await search.fill('tada');
  await alice.getByRole('group').last().getByRole('button').first().click();
  await expect(rowA.getByRole('button', { name: ':tada: 1명, 나도 누름' })).toBeVisible();
  await expect(rowB.getByRole('button', { name: ':tada: 1명' })).toBeVisible({ timeout: 3_000 });
});

test('MSG-07 리액션에 마우스를 올리면 누른 사람 목록(최대 10명 + "외 N명")을 보여준다', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const handles = [
    'bob',
    'carol',
    'dave',
    'erin',
    'frank',
    'grace',
    'henry',
    'iris',
    'jack',
    'kate',
    'leo',
    'mia',
  ];
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const ids = await userIds(api, wid, handles);
  const c = await createChannel(api, wid, uniqueName('qa-react-who'), ids);
  const m = await api.send(wid, c.id, unique('많은 리액션'));
  const ctx = await newContext(browser);
  for (const h of handles) {
    const u = await apiLogin(ctx.request, h);
    expect(
      (await u.call('PUT', `/workspaces/${wid}/messages/${m.id}/reactions/heart`)).status,
    ).toBeLessThan(300);
  }
  await openUrl(alice, wid, c.id, c.name);
  const chip = alice.locator(`#msg-${m.id}`).getByRole('button', { name: ':heart: 12명' });
  await chip.hover();
  const tip = alice.getByRole('tooltip');
  await expect(tip).toContainText(' 외 2명님이 :heart:(으)로 반응했습니다');
  const names = (await tip.textContent())!.split(' 외 ')[0]!.split(', ');
  expect(names).toHaveLength(10);
});

// ───────────────────────────── MSG-10 임시 저장
test('MSG-10 대화방을 옮기면 작성 중인 내용을 대화방별로 보관하고 돌아오면 복원하며, 사이드바에 임시 저장 표시를 한다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const draft = unique('작성 중인 내용');
  await composer(alice).click();
  await alice.keyboard.type(draft);
  await sidebar(alice).getByRole('link', { name: 'random', exact: true }).click();
  await expect(heading(alice, 'random')).toBeVisible();
  await expect(composer(alice)).toHaveText('');
  const general = sidebar(alice).getByRole('link', { name: 'general', exact: true });
  await expect(general).toHaveAccessibleDescription(/임시 저장됨/);
  await general.click();
  await expect(composer(alice)).toHaveText(draft);
  // 서버에 저장되어 다른 기기에서도 보인다
  const other = await loginAs(browser, 'alice', { readAll: false });
  await expect(composer(other)).toHaveText(draft, { timeout: 5_000 });
  // 보내면 임시 저장이 지워진다
  await composer(alice).click();
  await alice.keyboard.press('Enter');
  await expect(general).not.toHaveAccessibleDescription(/임시 저장됨/);
  await expect(
    sidebar(other).getByRole('link', { name: 'general', exact: true }),
  ).not.toHaveAccessibleDescription(/임시 저장됨/, { timeout: 5_000 });
});

// ───────────────────────────── MSG-06 · MSG-05 (M1에서 미룬 것)
test('MSG-06 스레드 답글이 있는 루트 메시지를 지우면 "이 메시지는 삭제되었습니다"로 남고 답글은 유지된다 (THR-01 그 스레드는 계속 열린다)', async ({
  browser,
}) => {
  const { pages, wid, c } = await room(browser, 'qa-del-root', ['alice', 'bob']);
  const [alice, bob] = pages as [Page, Page];
  const root = await apiOf(alice).send(wid, c.id, unique('지울 루트'));
  const reply = await apiOf(bob).sendDoc(wid, c.id, docOf(unique('남을 답글')), {
    threadRootId: root.id,
  });
  const row = alice.locator(`#msg-${root.id}`);
  await expect(row.getByRole('button', { name: /답글 1개/ })).toBeVisible({ timeout: 3_000 });
  await row.hover();
  await row.getByRole('button', { name: '삭제' }).click();
  await alice
    .getByRole('dialog', { name: '메시지를 삭제할까요?' })
    .getByRole('button', { name: '삭제' })
    .click();
  await expect(row.getByText('이 메시지는 삭제되었습니다.')).toBeVisible();
  const rowB = bob.locator(`#msg-${root.id}`);
  await expect(rowB.getByText('이 메시지는 삭제되었습니다.')).toBeVisible({ timeout: 3_000 });
  await rowB.getByRole('button', { name: /답글 1개/ }).click();
  await expect(threadPanel(bob)).toBeVisible();
  await expect(threadLog(bob).getByText(reply.contentText)).toBeVisible();
});

test('MSG-05 편집에서 새로 추가된 멘션에만 알림을 보낸다 (Activity)', async ({ browser }) => {
  const { pages, wid, c } = await room(browser, 'qa-edit-mention', ['alice', 'bob', 'carol']);
  const [alice, bobPage, carolPage] = pages as [Page, Page, Page];
  const bob = apiOf(bobPage);
  const carol = apiOf(carolPage);
  const mentionsOf = async (u: typeof bob, mid: string) =>
    (
      (await u.call('GET', `/workspaces/${wid}/activity?filter=mentions&limit=100`)).body
        .items as Array<{
        messageId: string;
      }>
    ).filter((x) => x.messageId === mid).length;
  const m = await apiOf(alice).sendDoc(wid, c.id, docOf(mentionUser(bob.userId), ' 처음'));
  await expect.poll(() => mentionsOf(bob, m.id)).toBe(1);
  expect(await mentionsOf(carol, m.id)).toBe(0);
  // 편집으로 carol을 더한다 (편집 작성기의 자동완성은 아래 별도 테스트)
  const r = await apiOf(alice).call('PATCH', `/workspaces/${wid}/messages/${m.id}`, {
    contentJson: docOf(mentionUser(bob.userId), ' 처음 ', mentionUser(carol.userId)),
  });
  expect(r.status).toBe(200);
  await expect.poll(() => mentionsOf(carol, m.id)).toBe(1);
  expect(await mentionsOf(bob, m.id)).toBe(1); // 이미 멘션된 bob에게는 다시 가지 않는다
  await expect(alice.locator(`#msg-${m.id}`).getByText('(편집됨)')).toBeVisible();
});

test('MSG-05 MSG-03 편집 작성기에서도 @를 입력하면 사람 자동완성이 떠서 새 멘션을 넣을 수 있다', async ({
  browser,
}) => {
  const { pages, wid, c } = await room(browser, 'qa-edit-ac', ['alice', 'carol']);
  const [alice] = pages as [Page];
  const m = await apiOf(alice).send(wid, c.id, unique('편집할 메시지'));
  await expect(alice.locator(`#msg-${m.id}`)).toBeVisible();
  await composer(alice).click();
  await alice.keyboard.press('ArrowUp');
  const editor = alice.getByRole('textbox', { name: '메시지 편집' });
  await expect(editor).toBeVisible();
  await alice.keyboard.press('End');
  await alice.keyboard.type(' @서연');
  await expect(suggestions(alice, '사람 제안').getByRole('option').first()).toContainText('박서연');
});

test('MSG-10 대화방을 열기만 하고 아무것도 쓰지 않으면 임시 저장을 만들거나 다시 저장하지 않는다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const puts: string[] = [];
  alice.on('request', (r) => {
    if (/\/draft$/.test(r.url()) && r.method() !== 'GET') puts.push(`${r.method()} ${r.url()}`);
  });
  for (const name of ['random', '품질', 'general', 'random']) {
    await sidebar(alice).getByRole('link', { name, exact: true }).click();
    await expect(heading(alice, name)).toBeVisible();
    await expect(composer(alice)).toBeVisible();
  }
  await sidebar(alice).getByRole('link', { name: '품질', exact: true }).click();
  await expect(heading(alice, '품질')).toBeVisible();
  expect(puts).toEqual([]);
  for (const name of ['random', '품질', 'general'])
    await expect(
      sidebar(alice).getByRole('link', { name, exact: true }),
    ).not.toHaveAccessibleDescription(/임시 저장됨/);
});
