import type { Browser, Page } from '@playwright/test';
import {
  apiLogin,
  apiOf,
  createChannel,
  docOf,
  expect,
  loginAs,
  mentionUser,
  messageLog,
  newContext,
  sidebar,
  test,
  threadLog,
  threadPanel,
  unique,
  uniqueName,
  userIds,
} from './helpers';
import { file, pdf, png } from './files';

const heading = (page: Page, name: string | RegExp) =>
  page.getByRole('heading', { level: 2, name });
async function openUrl(page: Page, path: string, name: string | RegExp) {
  await page.goto(path);
  await expect(heading(page, name)).toBeVisible({ timeout: 15_000 });
}
async function room(browser: Browser, prefix: string, handles: string[]) {
  const pages = await Promise.all(handles.map((h) => loginAs(browser, h)));
  const api = apiOf(pages[0]!);
  const wid = api.ws('sae-a').id;
  const ids = await userIds(api, wid, handles.slice(1));
  const c = await createChannel(api, wid, uniqueName(prefix), ids);
  for (const p of pages) await openUrl(p, `/w/${wid}/c/${c.id}`, c.name);
  return { pages, api, wid, c };
}
const threadComposer = (page: Page) =>
  threadPanel(page).getByRole('textbox', { name: '스레드에 답글' });
async function openThread(page: Page, rootId: string) {
  const row = page.locator(`#msg-${rootId}`);
  await row.hover();
  await row.getByRole('button', { name: '스레드에 답장' }).click();
  await expect(threadPanel(page)).toBeVisible();
}

test('THR-01 툴바의 "스레드에 답장"을 누르면 우측 패널에 스레드가 열리고, 맨 위에 루트, 그 아래 답글 목록과 입력창이 있다', async ({
  browser,
}) => {
  const { pages, wid, c } = await room(browser, 'qa-thr-open', ['alice', 'bob']);
  const [alice, bob] = pages as [Page, Page];
  const root = await apiOf(bob).send(wid, c.id, unique('루트 메시지'));
  await openThread(alice, root.id);
  const panel = threadPanel(alice);
  await expect(panel.getByRole('heading', { name: '스레드' })).toBeVisible();
  await expect(panel.getByText(`#${c.name}`)).toBeVisible();
  const log = threadLog(alice);
  const rootBox = (await log.getByText(root.contentText).boundingBox())!;
  const composerBox = (await threadComposer(alice).boundingBox())!;
  expect(rootBox.y).toBeLessThan(composerBox.y);
  await expect(log.getByText('아직 답글이 없습니다. 첫 답글을 남겨 보세요.')).toBeVisible();
  // 답글을 쓰면 스레드에만 나오고 채널 본문에는 나오지 않는다
  const text = unique('첫 답글');
  await threadComposer(alice).click();
  await alice.keyboard.type(text);
  await alice.keyboard.press('Enter');
  await expect(log.getByText(text)).toBeVisible();
  const replyBox = (await log.getByText(text).boundingBox())!;
  expect(replyBox.y).toBeGreaterThan(rootBox.y);
  await expect(messageLog(alice).getByText(text)).toHaveCount(0);
  await expect(messageLog(bob).getByText(text)).toHaveCount(0);
  await alice.getByRole('button', { name: '스레드 닫기' }).click();
  await expect(threadPanel(alice)).toHaveCount(0);
});

test('THR-01 스레드 답글에도 서식·멘션·리액션·편집·삭제를 똑같이 지원하고, 답글에는 다시 스레드를 달 수 없다', async ({
  browser,
}) => {
  const { pages, wid, c } = await room(browser, 'qa-thr-features', ['alice', 'bob']);
  const [alice, bob] = pages as [Page, Page];
  const root = await apiOf(alice).send(wid, c.id, unique('루트'));
  await openThread(alice, root.id);
  await openThread(bob, root.id);
  const tag = Date.now().toString(36);
  // 서식 + 멘션
  await threadComposer(alice).click();
  await alice.keyboard.type(`**굵게${tag}** `);
  await alice.keyboard.type('@이민준');
  await expect(
    alice.getByRole('listbox', { name: '사람 제안' }).getByRole('option').first(),
  ).toContainText('이민준');
  await alice.keyboard.press('Enter');
  await alice.keyboard.press('Enter');
  const replyB = threadLog(bob)
    .getByRole('article')
    .filter({ hasText: `굵게${tag}` });
  await expect(replyB.locator('strong', { hasText: `굵게${tag}` })).toBeVisible({ timeout: 3_000 });
  await expect(replyB.getByText('@이민준')).toBeVisible();
  await expect(replyB).toHaveAttribute('data-mentioned', 'true'); // bob을 멘션한 답글은 bob 화면에서 강조
  // 리액션
  await replyB.hover();
  await replyB.getByRole('button', { name: ':eyes:(으)로 반응' }).click();
  const replyA = threadLog(alice)
    .getByRole('article')
    .filter({ hasText: `굵게${tag}` });
  await expect(replyA.getByRole('button', { name: ':eyes: 1명' })).toBeVisible({ timeout: 3_000 });
  // 답글 툴바에는 "스레드에 답장"이 없다 (1단계만)
  await replyA.hover();
  const bar = replyA.getByRole('toolbar', { name: '메시지 작업' });
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('button', { name: '스레드에 답장' })).toHaveCount(0);
  // 편집
  await bar.getByRole('button', { name: '편집' }).click();
  const editor = threadPanel(alice).getByRole('textbox', { name: '메시지 편집' });
  await expect(editor).toBeVisible();
  await alice.keyboard.press('End');
  await alice.keyboard.type(' 고침');
  await alice.keyboard.press('Enter');
  await expect(replyB.getByText('(편집됨)')).toBeVisible({ timeout: 3_000 });
  await expect(replyB).toContainText('고침');
  // 삭제
  await replyA.hover();
  await replyA.getByRole('button', { name: '삭제' }).click();
  await alice
    .getByRole('dialog', { name: '메시지를 삭제할까요?' })
    .getByRole('button', { name: '삭제' })
    .click();
  await expect(threadLog(bob).getByText(`굵게${tag}`)).toHaveCount(0, { timeout: 3_000 });
});

test('THR-01 스레드 답글에도 파일을 붙일 수 있다: 스레드 작성기의 📎로 올리고 본문과 함께 보내면 상대 스레드에 첨부가 보이고, 채널 본문에는 나오지 않는다', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { pages, wid, c } = await room(browser, 'qa-thr-file', ['alice', 'bob']);
  const [alice, bob] = pages as [Page, Page];
  const root = await apiOf(alice).send(wid, c.id, unique('파일 루트'));
  await openThread(alice, root.id);
  await openThread(bob, root.id);
  const panel = threadPanel(alice);
  const tag = Date.now().toString(36);
  // 스레드 패널 안의 📎 버튼 (채널 작성기의 버튼이 아니라)
  const chooser = alice.waitForEvent('filechooser');
  await panel.getByRole('button', { name: '파일 첨부' }).click();
  await (
    await chooser
  ).setFiles([
    file(`thr-${tag}.png`, 'image/png', png(120, 80)),
    file(`thr-${tag}.pdf`, 'application/pdf', pdf()),
  ]);
  const attachments = panel.getByRole('list', { name: '첨부 파일' });
  await expect(attachments.getByRole('listitem')).toHaveCount(2);
  await expect(attachments.getByRole('progressbar')).toHaveCount(0, { timeout: 30_000 });
  // 채널 작성기에는 첨부가 쌓이지 않는다 (스레드 작성기와 따로)
  await expect(alice.getByRole('list', { name: '첨부 파일' })).toHaveCount(1);
  await threadComposer(alice).click();
  await alice.keyboard.type(`스레드 첨부 ${tag}`);
  await alice.keyboard.press('Enter');
  await expect(attachments).toHaveCount(0);
  const reply = threadLog(bob)
    .getByRole('article')
    .filter({ hasText: `스레드 첨부 ${tag}` });
  await expect(reply).toBeVisible({ timeout: 5_000 });
  await expect(reply.getByRole('link', { name: `다운로드: thr-${tag}.pdf` })).toBeVisible();
  await expect(reply.getByRole('button', { name: /이미지 열기: / })).toHaveCount(1);
  // 채널 본문에는 답글(첨부 포함)이 나오지 않는다
  await expect(messageLog(bob).getByText(`스레드 첨부 ${tag}`)).toHaveCount(0);
  await expect(messageLog(bob).getByRole('link', { name: `다운로드: thr-${tag}.pdf` })).toHaveCount(
    0,
  );
  // 다른 사람이 새로고침한 뒤에도(서버 기록) 답글에 첨부가 남아 있다
  await openUrl(bob, `/w/${wid}/c/${c.id}?thread=${root.id}`, c.name);
  await expect(threadPanel(bob)).toBeVisible();
  await expect(
    threadLog(bob)
      .getByRole('article')
      .filter({ hasText: `스레드 첨부 ${tag}` })
      .getByRole('link', { name: `다운로드: thr-${tag}.pdf` }),
  ).toBeVisible({ timeout: 10_000 });
});

test('THR-02 루트 아래에 참여자 아바타(최대 5명), "답글 N개", "마지막 답글 N분 전"을 보여주고 새 답글이 오면 실시간으로 갱신한다', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const { pages, api, wid, c } = await room(browser, 'qa-thr-summary', ['alice']);
  const [alice] = pages as [Page];
  const handles = ['bob', 'carol', 'dave', 'erin', 'frank', 'grace'];
  const ids = await userIds(api, wid, handles);
  await api.call('POST', `/workspaces/${wid}/channels/${c.id}/members`, { userIds: ids });
  const root = await api.send(wid, c.id, unique('요약 루트'));
  const row = alice.locator(`#msg-${root.id}`);
  const ctx = await newContext(browser);
  for (const [i, h] of handles.entries()) {
    const u = await apiLogin(ctx.request, h);
    await u.sendDoc(wid, c.id, docOf(`답글 ${i}`), { threadRootId: root.id });
    // 실시간 갱신: 새로고침 없이 수가 바뀐다
    await expect(row.getByRole('button', { name: new RegExp(`답글 ${i + 1}개`) })).toBeVisible({
      timeout: 3_000,
    });
  }
  const summary = row.getByRole('button', { name: /답글 6개/ });
  await expect(summary).toContainText(/마지막 답글 (방금|\d+분 전)/);
  const avatars = await summary.evaluate(
    (el) => el.querySelector('span[aria-hidden]')!.children.length,
  );
  expect(avatars).toBe(5);
  await summary.click();
  await expect(threadPanel(alice)).toBeVisible();
  await expect(threadLog(alice).getByText('답글 5')).toBeVisible();
});

test('THR-03 "채널에도 보내기"를 체크하고 보내면 채널 본문에도 나오고, 그 답글을 누르면 스레드로 간다', async ({
  browser,
}) => {
  const { pages, wid, c } = await room(browser, 'qa-thr-also', ['alice', 'bob']);
  const [alice, bob] = pages as [Page, Page];
  const root = await apiOf(alice).send(wid, c.id, unique('루트'));
  await openThread(alice, root.id);
  const also = threadPanel(alice).getByRole('checkbox', { name: '채널에도 보내기' });
  await expect(also).not.toBeChecked();
  const plain = unique('스레드에만');
  await threadComposer(alice).click();
  await alice.keyboard.type(plain);
  await alice.keyboard.press('Enter');
  const text = unique('채널에도 보낸 답글');
  await also.check();
  await threadComposer(alice).click();
  await alice.keyboard.type(text);
  await alice.keyboard.press('Enter');
  await expect(threadLog(alice).getByText(text)).toBeVisible();
  const inChannel = messageLog(bob).getByRole('article').filter({ hasText: text });
  await expect(inChannel).toBeVisible({ timeout: 3_000 });
  await expect(messageLog(bob).getByText(plain)).toHaveCount(0);
  // "스레드 답글: …" 형태이고, 누르면 스레드 패널이 열린다
  // 버튼 이름: "스레드 답글: {루트 미리보기} (스레드 열기)"
  const open = inChannel.getByRole('button', {
    name: `스레드 답글: ${root.contentText} (스레드 열기)`,
  });
  await expect(open).toBeVisible();
  await expect(inChannel).toContainText('스레드 답글:');
  await open.click();
  await expect(threadPanel(bob)).toBeVisible();
  await expect(threadLog(bob).getByText(root.contentText)).toBeVisible();
  await expect(threadLog(bob).getByText(text)).toBeVisible();
});

test('THR-04 스레드 메뉴에서 직접 팔로우·팔로우 해제하고, 팔로우한 스레드에 답글이 오면 Activity와 스레드 화면에 반영된다', async ({
  browser,
}) => {
  const { pages, wid, c } = await room(browser, 'qa-thr-follow', ['alice', 'bob', 'carol']);
  const [alice, , carolPage] = pages as [Page, Page, Page];
  const carol = apiOf(carolPage);
  const root = await apiOf(pages[1]!).send(wid, c.id, unique('팔로우 루트'));
  // carol은 루트·답글 작성자가 아니므로 팔로우하지 않은 상태
  await openThread(carolPage, root.id);
  const btn = threadPanel(carolPage).getByRole('button', { name: /^팔로우( 해제)?$/ });
  await expect(btn).toHaveText('팔로우');
  await btn.click();
  await expect(btn).toHaveText('팔로우 해제');
  // 팔로우한 스레드에 답글 → carol의 Activity·스레드 화면
  const reply = await apiOf(alice).sendDoc(wid, c.id, docOf(unique('팔로우한 답글')), {
    threadRootId: root.id,
  });
  await carolPage.getByRole('button', { name: '스레드 닫기' }).click();
  await sidebar(carolPage)
    .getByRole('link', { name: /^Activity/ })
    .click();
  const activity = carolPage.getByRole('region', { name: 'Activity' });
  await expect(activity.getByText('님이 스레드에 답글을 남겼습니다').first()).toBeVisible({
    timeout: 5_000,
  });
  await sidebar(carolPage)
    .getByRole('link', { name: /^스레드/ })
    .click();
  const threads = carolPage.getByRole('region', { name: '스레드' });
  await expect(threads.getByText(reply.contentText)).toBeVisible();
  // 팔로우 해제 → 이후 답글은 Activity에 오지 않는다
  await carol.call('DELETE', `/workspaces/${wid}/threads/${root.id}/follow`);
  const before = (await carol.call('GET', `/workspaces/${wid}/activity?filter=threads&limit=100`))
    .body.items.length;
  await apiOf(alice).sendDoc(wid, c.id, docOf(unique('해제 후 답글')), { threadRootId: root.id });
  await expect
    .poll(async () =>
      (await carol.call('GET', `/workspaces/${wid}/threads?limit=50`)).body.threads.some(
        (x: { root: { id: string } }) => x.root.id === root.id,
      ),
    )
    .toBe(false);
  expect(
    (await carol.call('GET', `/workspaces/${wid}/activity?filter=threads&limit=100`)).body.items
      .length,
  ).toBe(before);
  void alice;
});

test('THR-05 "스레드" 화면에 팔로우한 스레드를 최근 활동순으로 모으고, 안 읽은 답글이 있으면 강조하고 사이드바 "스레드"를 굵게 표시한다', async ({
  browser,
}) => {
  const { pages, wid, c } = await room(browser, 'qa-thr-list', ['alice', 'bob']);
  const [alice, bob] = pages as [Page, Page];
  const r1 = await apiOf(alice).send(wid, c.id, unique('오래된 스레드'));
  const r2 = await apiOf(alice).send(wid, c.id, unique('최근 스레드'));
  // alice의 다른 스레드 안 읽음을 먼저 비운다
  for (let cursor: string | null = null, n = 0; n < 20; n++) {
    const page: {
      threads: Array<{ root: { id: string; lastReplySeq: number }; hasUnread: boolean }>;
      nextCursor: string | null;
    } = (
      await apiOf(alice).call(
        'GET',
        `/workspaces/${wid}/threads?limit=50${cursor ? `&cursor=${cursor}` : ''}`,
      )
    ).body;
    for (const it of page.threads.filter((x) => x.hasUnread))
      await apiOf(alice).call('POST', `/workspaces/${wid}/threads/${it.root.id}/read`, {
        seq: it.root.lastReplySeq,
      });
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  await alice.reload();
  const link = sidebar(alice).getByRole('link', { name: /^스레드/ });
  await expect(link).toHaveAttribute('data-unread', 'false', { timeout: 15_000 });
  await apiOf(bob).sendDoc(wid, c.id, docOf(unique('r1 답글')), { threadRootId: r1.id });
  await apiOf(bob).sendDoc(wid, c.id, docOf(unique('r2 답글')), { threadRootId: r2.id });
  await apiOf(bob).sendDoc(wid, c.id, docOf(unique('r1 최신 답글')), { threadRootId: r1.id });
  // (실시간 갱신은 아래 별도 테스트) 새로고침해서 서버 값으로 확인한다
  await alice.reload();
  await expect(link).toHaveAttribute('data-unread', 'true', { timeout: 15_000 });
  expect(
    Number(await link.evaluate((el) => getComputedStyle(el).fontWeight)),
  ).toBeGreaterThanOrEqual(700);
  await link.click();
  const view = alice.getByRole('region', { name: '스레드' });
  const items = view.getByRole('article');
  await expect(items.first()).toContainText(r1.contentText); // r1이 가장 최근에 답글을 받음
  await expect(items.nth(1)).toContainText(r2.contentText);
  await expect(items.first()).toHaveAttribute('data-unread', 'true');
  await expect(items.first()).toContainText('안 읽은 답글 있음');
});

test('THR-05 "스레드" 화면에서 바로 답글을 쓸 수 있다', async ({ browser }) => {
  const { pages, wid, c } = await room(browser, 'qa-thr-inline', ['alice', 'bob']);
  const [alice] = pages as [Page];
  const root = await apiOf(alice).send(wid, c.id, unique('바로 답글'));
  await apiOf(pages[1]!).sendDoc(wid, c.id, docOf(unique('첫 답글')), { threadRootId: root.id });
  await sidebar(alice)
    .getByRole('link', { name: /^스레드/ })
    .click();
  const item = alice
    .getByRole('region', { name: '스레드' })
    .getByRole('article')
    .filter({ hasText: root.contentText });
  await expect(item).toBeVisible();
  // 화면을 떠나지 않고 쓸 수 있는 입력창과 "채널에도 보내기"가 있다
  const box = item.getByRole('textbox', { name: '스레드에 답글' });
  await expect(box).toBeVisible({ timeout: 3_000 });
  await expect(item.getByRole('checkbox', { name: '채널에도 보내기' })).not.toBeChecked();
  const text = unique('스레드 화면에서 답글');
  await box.click();
  await alice.keyboard.type(text);
  await alice.keyboard.press('Enter');
  await expect(item).toContainText(text);
  await expect(alice).toHaveURL(/\/threads$/); // 화면을 떠나지 않았다
  // 서버에도 그 스레드의 답글로 저장됐다
  const replies = (await apiOf(alice).call('GET', `/workspaces/${wid}/messages/${root.id}/replies`))
    .body;
  expect(JSON.stringify(replies)).toContain(text);
});

test('THR-04 루트 작성자·답글 작성자·스레드에서 멘션된 사람은 자동으로 팔로우된다 (화면의 팔로우 버튼)', async ({
  browser,
}) => {
  const { pages, wid, c } = await room(browser, 'qa-thr-auto', ['alice', 'bob', 'carol', 'dave']);
  const [alice, bob, carol, dave] = pages as [Page, Page, Page, Page];
  const root = await apiOf(alice).send(wid, c.id, unique('자동 팔로우'));
  await apiOf(bob).sendDoc(wid, c.id, docOf('답글'), { threadRootId: root.id });
  await apiOf(bob).sendDoc(wid, c.id, docOf(mentionUser(apiOf(carol).userId), ' 봐 주세요'), {
    threadRootId: root.id,
  });
  for (const [p, following] of [
    [alice, true],
    [bob, true],
    [carol, true],
    [dave, false],
  ] as const) {
    await openThread(p, root.id);
    await expect(threadPanel(p).getByRole('button', { name: /^팔로우( 해제)?$/ })).toHaveText(
      following ? '팔로우 해제' : '팔로우',
    );
  }
});

test('THR-04 THR-05 팔로우한 스레드에 새 답글이 오면 새로고침 없이 사이드바 "스레드" 수가 바뀐다', async ({
  browser,
}) => {
  const { pages, wid, c } = await room(browser, 'qa-thr-live', ['alice', 'bob']);
  const [alice] = pages as [Page];
  const api = apiOf(alice);
  const root = await api.send(wid, c.id, unique('실시간 스레드'));
  await sidebar(alice).getByRole('link', { name: 'general', exact: true }).click();
  const serverCount = async () =>
    (await api.call('GET', `/workspaces/${wid}/threads?limit=1`)).body.unreadCount as number;
  const before = await serverCount();
  const link = sidebar(alice).getByRole('link', { name: /^스레드/ });
  const shown = async () =>
    Number(/안 읽음 (\d+)개/.exec((await link.textContent()) ?? '')?.[1] ?? 0);
  await expect.poll(shown).toBe(before);
  await apiOf(pages[1]!).sendDoc(wid, c.id, docOf(unique('새 답글')), { threadRootId: root.id });
  await expect.poll(serverCount).toBe(before + 1);
  await expect.poll(shown, { timeout: 5_000 }).toBe(before + 1);
});
