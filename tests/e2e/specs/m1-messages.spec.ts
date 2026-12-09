import { type Browser, type Page } from '@playwright/test';
import {
  type Api,
  apiOf,
  composer,
  createChannel,
  expect,
  loginAs,
  messageLog,
  messageRow,
  sidebar,
  test,
  unique,
  uniqueName,
  userIds,
} from './helpers';

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 2, name });
const MESSAGES_POST = /\/api\/v1\/workspaces\/[^/]+\/channels\/[^/]+\/messages$/;

/** alice·bob이 함께 있는 새 채널을 만들고 두 사람 모두 그 채널을 연다 */
async function pair(browser: Browser, prefix: string, aliceOpts = {}) {
  const [alice, bob] = await Promise.all([
    loginAs(browser, 'alice', aliceOpts),
    loginAs(browser, 'bob'),
  ]);
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  const c = await createChannel(api, wid, uniqueName(prefix), [bobId!]);
  await Promise.all([alice, bob].map((p) => openUrl(p, wid, c.id, c.name)));
  return { alice, bob, api, bobApi: apiOf(bob), wid, c };
}
async function openUrl(page: Page, wid: string, cid: string, name: string, query = '') {
  await page.goto(`/w/${wid}/c/${cid}${query}`);
  // 개발 서버(Vite)는 새로고침마다 모듈 수백 개를 따로 보낸다. 부하가 있으면 첫 화면까지 9초 넘게 걸린 적이 있다
  await expect(heading(page, name)).toBeVisible({ timeout: 15_000 });
}
/** bob이 n개를 보낸다. 보낸 메시지(id, seq)를 순서대로 돌려준다 */
async function fill(bob: Api, wid: string, cid: string, n: number, prefix = '기록') {
  const out: Array<{ id: string; seq: number; text: string }> = [];
  for (let i = 1; i <= n; i++) {
    const text = `${prefix} ${String(i).padStart(3, '0')}`;
    const m = await bob.send(wid, cid, text);
    out.push({ id: m.id, seq: m.seq, text });
  }
  return out;
}
const scroller = (page: Page) => page.getByTestId('message-list');
const inViewport = async (page: Page, text: string) => {
  if ((await messageRow(page, text).count()) === 0) return false; // 가상 목록 밖(DOM에 없음)
  const box = await scroller(page).boundingBox();
  const row = await messageRow(page, text).boundingBox({ timeout: 1_000 });
  return !!box && !!row && row.y + row.height > box.y && row.y < box.y + box.height;
};

// ───────────────────────────── MSG-01
test('MSG-01 Enter로 전송하고 Shift+Enter로 줄을 바꾼다', async ({ browser }) => {
  const { alice, bob } = await pair(browser, 'qa-enter');
  const a = unique('첫 줄');
  const b = unique('둘째 줄');
  await composer(alice).click();
  await alice.keyboard.type(a);
  await alice.keyboard.press('Shift+Enter');
  await alice.keyboard.type(b);
  // 아직 보내지 않았다: 작성기에 두 줄이 있다
  await expect(composer(alice).locator('p')).toHaveCount(2);
  await expect(messageLog(alice).getByText(a)).toHaveCount(0);
  await alice.keyboard.press('Enter');
  await expect(composer(alice)).toHaveText('');
  const row = messageRow(bob, a);
  await expect(row).toBeVisible({ timeout: 3_000 });
  const first = (await row.getByText(a).boundingBox())!;
  const second = (await row.getByText(b).boundingBox())!;
  expect(second.y).toBeGreaterThan(first.y); // 한 메시지 안에서 다음 줄
});

test('MSG-01 40,000자를 넘으면 전송 버튼을 비활성화하고 넘은 글자 수를 표시한다. 40,000자는 보낼 수 있다', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { alice, bob, api, wid, c } = await pair(browser, 'qa-40k');
  const send = alice.getByRole('button', { name: '보내기' });
  await expect(send).toBeDisabled(); // 빈 입력
  await composer(alice).click();
  const cdp = await alice.context().newCDPSession(alice);
  await cdp.send('Input.insertText', { text: 'a'.repeat(40_001) });
  await expect(alice.getByRole('status').filter({ hasText: '1자 초과' })).toBeVisible();
  await expect(send).toBeDisabled();
  await alice.keyboard.press('Enter'); // Enter로도 보내지 않는다
  await expect(alice.getByRole('status').filter({ hasText: '1자 초과' })).toBeVisible();
  await alice.keyboard.press('Backspace');
  await expect(alice.getByRole('status').filter({ hasText: '자 초과' })).toHaveCount(0);
  await expect(send).toBeEnabled();
  await send.click();
  await expect(composer(alice)).toHaveText('');
  await expect
    .poll(async () => {
      const r = await api.call('GET', `/workspaces/${wid}/channels/${c.id}/messages`);
      return r.body.messages.at(-1)?.contentText.length;
    })
    .toBe(40_000);
  await expect(messageLog(bob).getByText(/^a{100}/)).toBeVisible({ timeout: 5_000 });
});

test('MSG-01 낙관적 업데이트: 보내자마자 "전송 중"으로 보이고, 서버가 확인하면 확정한다', async ({
  browser,
}) => {
  const { alice, bob } = await pair(browser, 'qa-optimistic');
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await alice.route(MESSAGES_POST, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await gate;
    await route.continue();
  });
  const text = unique('낙관적');
  await composer(alice).click();
  await alice.keyboard.type(text);
  await alice.keyboard.press('Enter');
  const pending = messageLog(alice).locator('[aria-busy="true"]', { hasText: text });
  await expect(pending).toBeVisible();
  await expect(pending.getByText('전송 중…')).toBeVisible(); // 06 §5.2 보이는 caption
  await expect(messageLog(bob).getByText(text)).toHaveCount(0); // 아직 서버에 가지 않았다
  release();
  await expect(messageRow(alice, text)).toBeVisible();
  await expect(messageLog(alice).locator('[aria-busy="true"]', { hasText: text })).toHaveCount(0);
  await expect(messageLog(alice).getByText(text)).toHaveCount(1); // 확정 후 중복 없음
  await expect(messageLog(bob).getByText(text)).toBeVisible({ timeout: 3_000 });
});

test('MSG-01 전송에 실패하면 빨간색으로 [재전송] [삭제]를 보여주고, 재전송은 같은 clientMsgId로 보낸다', async ({
  browser,
}) => {
  const { alice, bob } = await pair(browser, 'qa-fail');
  const ids: string[] = [];
  await alice.route(MESSAGES_POST, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    ids.push(route.request().postDataJSON().clientMsgId);
    await route.abort('failed');
  });
  const text = unique('실패');
  await composer(alice).click();
  await alice.keyboard.type(text);
  await alice.keyboard.press('Enter');
  const alert = messageLog(alice).getByRole('alert').filter({ hasText: '전송하지 못했습니다.' });
  await expect(alert).toBeVisible();
  const rgb = await alert.evaluate((el) => getComputedStyle(el).color);
  const [r, g, b] = rgb.match(/\d+/g)!.map(Number);
  expect(r).toBeGreaterThan(150);
  expect(r).toBeGreaterThan(g! + 60);
  expect(r).toBeGreaterThan(b! + 60);
  await alice.unroute(MESSAGES_POST);
  const sent = alice.waitForRequest(
    (req) => MESSAGES_POST.test(req.url()) && req.method() === 'POST',
  );
  await alert.getByRole('button', { name: '재전송' }).click();
  expect((await sent).postDataJSON().clientMsgId).toBe(ids[0]);
  await expect(messageLog(bob).getByText(text)).toHaveCount(1, { timeout: 3_000 });
  await expect(alert).toHaveCount(0);
  await expect(messageLog(alice).getByText(text)).toHaveCount(1);

  // 서버가 거절한 메시지는 [삭제]하면 화면에서 사라지고 다른 사람에게 가지 않는다
  await alice.route(MESSAGES_POST, (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'VALIDATION_FAILED', message: 'x' } }),
        })
      : route.continue(),
  );
  const gone = unique('지울 메시지');
  await composer(alice).click();
  await alice.keyboard.type(gone);
  await alice.keyboard.press('Enter');
  const alert2 = messageLog(alice).getByRole('alert').filter({ hasText: '전송하지 못했습니다.' });
  await expect(alert2).toBeVisible();
  await alert2.getByRole('button', { name: '삭제' }).click();
  await expect(messageLog(alice).getByText(gone)).toHaveCount(0);
  await alice.reload(); // 대기열(IndexedDB)에서도 빠졌다
  await expect(messageLog(alice)).toBeVisible();
  await expect(messageLog(alice).getByText(gone)).toHaveCount(0);
  await expect(messageLog(bob).getByText(gone)).toHaveCount(0);
});

// ───────────────────────────── MSG-02
test('MSG-02 Markdown 입력 규칙(굵게·기울임·취소선·코드·코드블록·인용·리스트·번호 리스트)이 받는 쪽에도 같은 서식으로 보인다', async ({
  browser,
}) => {
  test.setTimeout(60_000); // 8가지 서식을 하나씩 보내고 받는 쪽에서 확인한다 (평소 11~17초)
  const { alice, bob } = await pair(browser, 'qa-md');
  const tag = Date.now().toString(36);
  const send = alice.getByRole('button', { name: '보내기' });
  const cases: Array<{ input: string[]; selector: string; text: string }> = [
    { input: [`**굵게${tag}** `, '끝'], selector: 'strong', text: `굵게${tag}` },
    { input: [`*기울임${tag}* `, '끝'], selector: 'em', text: `기울임${tag}` },
    { input: [`~~취소${tag}~~ `, '끝'], selector: 's', text: `취소${tag}` },
    { input: [`\`코드${tag}\` `, '끝'], selector: 'code', text: `코드${tag}` },
    { input: ['> ', `인용${tag}`], selector: 'blockquote', text: `인용${tag}` },
    { input: ['- ', `목록${tag}`], selector: 'ul > li', text: `목록${tag}` },
    { input: ['1. ', `번호${tag}`], selector: 'ol > li', text: `번호${tag}` },
    { input: ['``` ', `블록${tag}`], selector: 'pre', text: `블록${tag}` },
  ];
  for (const c of cases) {
    await composer(alice).click();
    for (const part of c.input) await alice.keyboard.type(part);
    await send.click();
    await expect(composer(alice)).toHaveText('');
    await expect(
      messageLog(bob).locator(c.selector, { hasText: c.text }),
      `${c.selector} ← ${c.input.join('')}`,
    ).toBeVisible({ timeout: 3_000 });
    // 서식 기호는 남지 않는다
    await expect(messageLog(bob).getByText(/\*\*|~~|```/)).toHaveCount(0);
  }
});

test('MSG-02 서식 툴바(굵게·기울임·취소선·링크·리스트·코드·코드블록)와 단축키(Ctrl/Cmd+B/I/Shift+X)', async ({
  browser,
}) => {
  // 서식 7가지와 단축키 3개를 두 사람 화면에서 차례로 확인하는 긴 시나리오라 기본 30초를 넘길 수 있다
  test.slow();
  const { alice, bob } = await pair(browser, 'qa-toolbar');
  const bar = alice.getByRole('toolbar', { name: '서식' });
  const btn = (name: string) => bar.getByRole('button', { name });
  const send = alice.getByRole('button', { name: '보내기' });
  const tag = Date.now().toString(36);

  // 단축키: 선택한 글자에 굵게·기울임·취소선
  await composer(alice).click();
  await alice.keyboard.type(`단축키${tag}`);
  await alice.keyboard.press('ControlOrMeta+a');
  await alice.keyboard.press('ControlOrMeta+b');
  await alice.keyboard.press('ControlOrMeta+i');
  await alice.keyboard.press('ControlOrMeta+Shift+x');
  await expect(btn('굵게 (Ctrl+B)')).toHaveAttribute('aria-pressed', 'true');
  await expect(btn('기울임 (Ctrl+I)')).toHaveAttribute('aria-pressed', 'true');
  await expect(btn('취소선 (Ctrl+Shift+X)')).toHaveAttribute('aria-pressed', 'true');
  await alice.keyboard.press('Enter');
  const row1 = messageRow(bob, `단축키${tag}`);
  await expect(row1.locator('strong')).toHaveText(`단축키${tag}`, { timeout: 3_000 });
  await expect(row1.locator('em')).toHaveText(`단축키${tag}`);
  await expect(row1.locator('s')).toHaveText(`단축키${tag}`);

  // 툴바 버튼: 굵게 켜고 쓰고 끄고 쓰기, 코드
  await composer(alice).click();
  await btn('굵게 (Ctrl+B)').click();
  await expect(btn('굵게 (Ctrl+B)')).toHaveAttribute('aria-pressed', 'true');
  await alice.keyboard.type(`툴바굵게${tag}`);
  await btn('굵게 (Ctrl+B)').click();
  await expect(btn('굵게 (Ctrl+B)')).toHaveAttribute('aria-pressed', 'false');
  await alice.keyboard.type(' 보통 ');
  await btn('기울임 (Ctrl+I)').click();
  await alice.keyboard.type(`툴바기울임${tag}`);
  await btn('기울임 (Ctrl+I)').click();
  await btn('취소선 (Ctrl+Shift+X)').click();
  await alice.keyboard.type(`툴바취소${tag}`);
  await btn('취소선 (Ctrl+Shift+X)').click();
  await btn('코드 (Ctrl+E)').click();
  await alice.keyboard.type(`툴바코드${tag}`);
  await send.click();
  const row2 = messageRow(bob, `툴바굵게${tag}`);
  await expect(row2.locator('strong')).toHaveText(`툴바굵게${tag}`, { timeout: 3_000 });
  await expect(row2.locator('em')).toHaveText(`툴바기울임${tag}`);
  await expect(row2.locator('s')).toHaveText(`툴바취소${tag}`);
  await expect(row2.locator('code')).toHaveText(`툴바코드${tag}`);
  await expect(row2).toContainText('보통');

  // 링크: 글자를 고르고 [링크] → 주소 → 적용
  await composer(alice).click();
  await alice.keyboard.type(`링크글${tag}`);
  await alice.keyboard.press('ControlOrMeta+a');
  await btn('링크').click();
  const dlg = alice.getByRole('dialog', { name: '링크 넣기' });
  await dlg.getByRole('textbox', { name: '주소' }).fill('javascript:alert(1)');
  await dlg.getByRole('button', { name: '적용' }).click();
  await expect(dlg.getByText('http, https, mailto 주소만 쓸 수 있습니다.')).toBeVisible();
  await dlg.getByRole('textbox', { name: '주소' }).fill('example.com/qa');
  await dlg.getByRole('button', { name: '적용' }).click();
  await expect(dlg).toHaveCount(0);
  await send.click();
  const link = messageLog(bob).getByRole('link', { name: `링크글${tag}` });
  await expect(link).toHaveAttribute('href', 'https://example.com/qa', { timeout: 3_000 });

  // 리스트·번호 리스트·코드블록 버튼
  for (const [name, selector] of [
    ['글머리 기호 목록', 'ul > li'],
    ['번호 목록', 'ol > li'],
    ['코드블록', 'pre'],
  ] as const) {
    await composer(alice).click();
    await btn(name).click();
    await expect(btn(name)).toHaveAttribute('aria-pressed', 'true');
    await alice.keyboard.type(`${name}${tag}`);
    await send.click();
    await expect(messageLog(bob).locator(selector, { hasText: `${name}${tag}` })).toBeVisible({
      timeout: 3_000,
    });
  }
});

test('MSG-02 URL은 자동으로 링크가 되고, 새 탭으로 열며 rel="noopener noreferrer"를 붙인다', async ({
  browser,
}) => {
  const { alice, bob } = await pair(browser, 'qa-autolink');
  const url = `https://example.org/qa/${Date.now().toString(36)}?q=1`;
  await composer(alice).click();
  await alice.keyboard.type(`참고 ${url} 입니다`);
  await alice.keyboard.press('Enter');
  for (const page of [alice, bob]) {
    const link = messageLog(page).getByRole('link', { name: url });
    await expect(link).toHaveAttribute('href', url, { timeout: 3_000 });
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }
});

test('MSG-02 코드블록에 언어를 지정하면 구문 강조를 적용한다', async ({ browser }) => {
  const { alice, bob } = await pair(browser, 'qa-highlight');
  const tag = Date.now().toString(36);
  await composer(alice).click();
  await alice.keyboard.type('```ts ');
  await alice.keyboard.type(`const qa${tag} = "문자열" + 42;`);
  await alice.getByRole('button', { name: '보내기' }).click();
  const pre = messageLog(bob).locator('pre', { hasText: `qa${tag}` });
  await expect(pre).toHaveAttribute('data-language', 'ts', { timeout: 3_000 });
  // 토큰(키워드·문자열·숫자)이 기본 글자색과 다른 색으로 칠해진다
  await expect
    .poll(() =>
      pre.evaluate((el) => {
        const base = getComputedStyle(el).color;
        return [...el.querySelectorAll('span')].filter((s) => getComputedStyle(s).color !== base)
          .length;
      }),
    )
    .toBeGreaterThanOrEqual(3);
  // 언어가 없으면 강조하지 않는다
  await composer(alice).click();
  await alice.keyboard.type('``` ');
  await alice.keyboard.type(`const plain${tag} = 1;`);
  await alice.getByRole('button', { name: '보내기' }).click();
  const plain = messageLog(bob).locator('pre', { hasText: `plain${tag}` });
  await expect(plain).toBeVisible({ timeout: 3_000 });
  await expect(plain).not.toHaveAttribute('data-language', /.+/);
  expect(await plain.locator('span').count()).toBe(0);
});

// ───────────────────────────── MSG-05
test('MSG-05 편집 중에 Enter는 저장, Esc는 취소다', async ({ browser }) => {
  const { alice, bob } = await pair(browser, 'qa-edit');
  const text = unique('원본');
  await composer(alice).click();
  await alice.keyboard.type(text);
  await alice.keyboard.press('Enter');
  await expect(messageRow(bob, text)).toBeVisible({ timeout: 3_000 });
  // Esc: 취소
  await composer(alice).click();
  await alice.keyboard.press('ArrowUp');
  const editor = alice.getByRole('textbox', { name: '메시지 편집' });
  await expect(editor).toBeVisible();
  await alice.keyboard.press('ControlOrMeta+a');
  await alice.keyboard.type('취소될 내용');
  await alice.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(messageRow(alice, text)).not.toContainText('취소될 내용');
  await expect(messageRow(alice, text).getByText('(편집됨)')).toHaveCount(0);
  await expect(composer(alice)).toBeFocused(); // 작성기로 돌아온다
  // Enter: 저장
  await messageRow(alice, text).hover();
  await messageRow(alice, text).getByRole('button', { name: '편집' }).click();
  await expect(editor).toBeVisible();
  await alice.keyboard.press('ControlOrMeta+a');
  await alice.keyboard.type(`${text} 저장됨`);
  await alice.keyboard.press('Enter');
  await expect(editor).toHaveCount(0);
  await expect(messageRow(bob, `${text} 저장됨`)).toBeVisible({ timeout: 3_000 });
  await expect(messageLog(bob).getByText('취소될 내용')).toHaveCount(0);
});

test('MSG-05 편집된 메시지에는 "(편집됨)"을 표시하고, 마우스를 올리면 편집 시각을 툴팁으로 보여준다', async ({
  browser,
}) => {
  const { alice, bob, bobApi, wid, c } = await pair(browser, 'qa-edited');
  const m = await bobApi.send(wid, c.id, unique('편집 대상'));
  const r = await bobApi.call('PATCH', `/workspaces/${wid}/messages/${m.id}`, {
    contentJson: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: `${m.contentText} 수정` }] }],
    },
  });
  expect(r.status).toBe(200);
  const edited = messageRow(alice, `${m.contentText} 수정`).getByText('(편집됨)');
  await expect(edited).toBeVisible({ timeout: 3_000 });
  await edited.hover();
  const tip = alice.getByRole('tooltip');
  await expect(tip).toContainText(/에 편집함$/);
  // 툴팁 시각 = 서버의 editedAt (내 시간대 Asia/Seoul)
  const at = new Date(r.body.editedAt);
  const hh = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric' })
    .format(at)
    .replace(/시$/, '');
  await expect(tip).toContainText(`${at.getFullYear()}년`);
  await expect(tip).toContainText(hh.trim());
  await expect(messageRow(bob, `${m.contentText} 수정`).getByText('(편집됨)')).toBeVisible();
});

// ───────────────────────────── MSG-09
test('MSG-09 안 읽은 메시지가 없으면 대화방에 들어갈 때 맨 아래로 이동한다', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const bob = apiOf(await loginAs(browser, 'bob'));
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  const c = await createChannel(api, wid, uniqueName('qa-bottom'), [bobId!]);
  const msgs = await fill(bob, wid, c.id, 80);
  await api.readAll();
  await openUrl(alice, wid, c.id, c.name);
  await expect(messageRow(alice, msgs.at(-1)!.text)).toBeVisible();
  await expect.poll(() => inViewport(alice, msgs.at(-1)!.text)).toBe(true);
  await expect(alice.getByRole('button', { name: /^↓/ })).toHaveCount(0);
  await expect(alice.getByRole('separator', { name: '새 메시지' })).toHaveCount(0);
});

test('MSG-09 안 읽은 메시지가 있으면 대화방에 들어갈 때 첫 안 읽은 메시지로 이동한다 (처음 여는 대화방)', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const bob = apiOf(await loginAs(browser, 'bob'));
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  const c = await createChannel(api, wid, uniqueName('qa-unread'), [bobId!]);
  const msgs = await fill(bob, wid, c.id, 120);
  await api.call('POST', `/workspaces/${wid}/channels/${c.id}/read`, { seq: msgs[39]!.seq });
  await alice.bringToFront();
  await openUrl(alice, wid, c.id, c.name);
  await expect(alice.getByRole('separator', { name: '새 메시지' })).toBeVisible();
  await expect.poll(() => inViewport(alice, msgs[40]!.text)).toBe(true); // 첫 안 읽은 메시지
  await expect.poll(() => inViewport(alice, msgs.at(-1)!.text)).toBe(false); // 맨 아래로 가지 않는다
});

test('MSG-09 안 읽은 메시지가 있으면 대화방에 들어갈 때 첫 안 읽은 메시지로 이동한다 (이미 열어 본 대화방에 다시 들어갈 때)', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const bob = apiOf(await loginAs(browser, 'bob'));
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  const c = await createChannel(api, wid, uniqueName('qa-revisit'), [bobId!]);
  await fill(bob, wid, c.id, 30, '이전');
  // 전제: 첫 방문 때 안 읽은 메시지가 없다. (NOTI-01은 "화면에 보이는 마지막 메시지까지"만 읽음 처리하므로
  // 한 화면보다 많은 안 읽음이 있으면 첫 방문만으로는 다 읽음이 되지 않는다)
  await api.readAll();
  await alice.bringToFront();
  await openUrl(alice, wid, c.id, c.name);
  const link = sidebar(alice).getByRole('link', { name: c.name, exact: true });
  await expect(link).toHaveAttribute('data-unread', 'false');
  await expect(messageLog(alice).getByText('이전 030')).toBeVisible(); // 맨 아래에서 시작
  await sidebar(alice).getByRole('link', { name: 'random', exact: true }).click();
  const msgs = await fill(bob, wid, c.id, 60, '새로');
  await expect(link).toHaveAttribute('data-unread', 'true', { timeout: 3_000 });
  await link.click();
  await expect(heading(alice, c.name)).toBeVisible();
  await expect(alice.getByRole('separator', { name: '새 메시지' })).toBeVisible();
  await expect.poll(() => inViewport(alice, msgs[0]!.text)).toBe(true);
});

test('MSG-09 위로 스크롤하면 과거 메시지를 50개씩 불러오고, 불러온 뒤에도 스크롤 위치를 유지한다', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const bob = apiOf(await loginAs(browser, 'bob'));
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  const c = await createChannel(api, wid, uniqueName('qa-older'), [bobId!]);
  const msgs = await fill(bob, wid, c.id, 160);
  await api.readAll();
  const first = alice.waitForResponse((r) => r.url().includes(`/channels/${c.id}/messages`));
  await openUrl(alice, wid, c.id, c.name);
  expect((await (await first).json()).messages).toHaveLength(50);
  const minSeq = () =>
    scroller(alice)
      .locator('[data-seq]')
      .evaluateAll((els) => Math.min(...els.map((e) => Number(e.getAttribute('data-seq')))));
  await expect(messageRow(alice, msgs.at(-1)!.text)).toBeVisible();
  // 맨 위로 올리면 before= 로 50개를 더 받는다
  const older = alice.waitForResponse((r) => r.url().includes('before='));
  const oldestLoaded = msgs[110]!; // 처음 받은 50개 중 가장 오래된 것
  await scroller(alice).evaluate((el) => (el.scrollTop = 0));
  await expect(messageRow(alice, oldestLoaded.text)).toBeVisible();
  const yBefore = (await messageRow(alice, oldestLoaded.text).boundingBox())!.y;
  const res = await older;
  expect(res.url()).toContain(`before=${oldestLoaded.seq}`);
  expect((await res.json()).messages).toHaveLength(50);
  await expect.poll(minSeq).toBeLessThan(oldestLoaded.seq);
  // 보던 메시지가 화면의 같은 자리에 있다 (위로 튀지 않는다)
  await expect
    .poll(async () =>
      Math.abs((await messageRow(alice, oldestLoaded.text).boundingBox())!.y - yBefore),
    )
    .toBeLessThanOrEqual(4);
});

test('MSG-09 맨 아래가 아닌 곳을 보고 있을 때 새 메시지가 오면 자동으로 스크롤하지 않고 "↓ 새 메시지 N개" 버튼을 보여준다', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const bob = apiOf(await loginAs(browser, 'bob'));
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  const c = await createChannel(api, wid, uniqueName('qa-jump'), [bobId!]);
  const msgs = await fill(bob, wid, c.id, 60);
  await api.readAll();
  await openUrl(alice, wid, c.id, c.name);
  await expect.poll(() => inViewport(alice, msgs.at(-1)!.text)).toBe(true);
  await scroller(alice).evaluate((el) => (el.scrollTop = el.scrollTop - 800));
  await expect(alice.getByRole('button', { name: '↓ 최신 메시지로' })).toBeVisible();
  const top = await scroller(alice).evaluate((el) => el.scrollTop);
  const a = await bob.send(wid, c.id, unique('새로 온 1'));
  const b = await bob.send(wid, c.id, unique('새로 온 2'));
  await expect(alice.getByRole('button', { name: '↓ 새 메시지 2개' })).toBeVisible({
    timeout: 3_000,
  });
  expect(await scroller(alice).evaluate((el) => el.scrollTop)).toBe(top);
  expect(await inViewport(alice, a.contentText)).toBe(false);
  await alice.getByRole('button', { name: '↓ 새 메시지 2개' }).click();
  await expect.poll(() => inViewport(alice, b.contentText)).toBe(true);
  await expect(alice.getByRole('button', { name: /^↓/ })).toHaveCount(0);
});

test('MSG-09 메시지 링크로 들어오면 그 메시지가 가운데 오도록 앞뒤를 불러오고 잠시 강조한다', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const bob = apiOf(await loginAs(browser, 'bob'));
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  const c = await createChannel(api, wid, uniqueName('qa-link'), [bobId!]);
  const msgs = await fill(bob, wid, c.id, 200);
  await api.readAll();
  const target = msgs[60]!;
  const around = alice.waitForResponse((r) => r.url().includes(`around=${target.seq}`));
  await openUrl(alice, wid, c.id, c.name, `?m=${target.id}`);
  await around;
  const row = alice.locator(`#msg-${target.id}`);
  await expect(row).toBeVisible();
  await expect(row.locator('[data-highlighted="true"]')).toBeAttached();
  const box = (await scroller(alice).boundingBox())!;
  const r = (await row.boundingBox())!;
  const center = r.y + r.height / 2 - (box.y + box.height / 2);
  expect(Math.abs(center)).toBeLessThan(box.height * 0.15); // 가운데
  await expect(alice).not.toHaveURL(/[?&]m=/); // 처리한 뒤 주소에서 지운다
  await expect(row.locator('[data-highlighted="true"]')).toHaveCount(0, { timeout: 5_000 }); // 잠시
  // 최신 메시지는 아직 불러오지 않았다 (앞뒤만)
  await expect(messageRow(alice, msgs.at(-1)!.text)).toHaveCount(0);
});

// ───────────────────────────── MSG-11
test('MSG-11 "링크 복사"로 메시지 고유 URL을 복사하고, 그 URL을 연 사람은 그 메시지로 간다', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { alice, bob, bobApi, wid, c } = await pair(browser, 'qa-copy', {
    context: { permissions: ['clipboard-read', 'clipboard-write'] },
  });
  const msgs = await fill(bobApi, wid, c.id, 70);
  const target = msgs[0]!;
  await alice.goto(`/w/${wid}/c/${c.id}?m=${target.id}`);
  const row = messageRow(alice, target.text);
  await expect(row).toBeVisible();
  await row.hover();
  await row.getByRole('button', { name: '링크 복사' }).click();
  const copied = await alice.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe(`http://localhost:5173/w/${wid}/c/${c.id}?m=${target.id}`);
  await bob.goto(copied);
  await expect(bob.locator(`#msg-${target.id}`)).toBeVisible();
  await expect(bob.locator(`#msg-${target.id} [data-highlighted="true"]`)).toBeAttached();
  // 더보기 메뉴의 "링크 복사"도 같은 주소
  await alice.evaluate(() => navigator.clipboard.writeText(''));
  await row.hover();
  await row.getByRole('button', { name: '더보기' }).click();
  await alice.getByRole('menuitem', { name: '링크 복사' }).click();
  expect(await alice.evaluate(() => navigator.clipboard.readText())).toBe(copied);
});

// ───────────────────────────── NOTI-01
test('NOTI-01 대화방을 열고 창에 포커스가 있으면 화면에 보이는 마지막 메시지까지만 읽음 처리하고, 맨 아래까지 보면 모두 읽음', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const bob = apiOf(await loginAs(browser, 'bob'));
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  const c = await createChannel(api, wid, uniqueName('qa-visible-read'), [bobId!]);
  await api.readAll();
  const msgs = await fill(bob, wid, c.id, 100); // 한 화면(약 13행)보다 훨씬 많은 안 읽음
  await alice.bringToFront();
  await openUrl(alice, wid, c.id, c.name);
  await expect(alice.getByRole('separator', { name: '새 메시지' })).toBeVisible();
  const lastVisibleSeq = () =>
    scroller(alice).evaluate((el) => {
      const box = el.getBoundingClientRect();
      return Math.max(
        0,
        ...[...el.querySelectorAll('[data-seq]')]
          .filter((r) => {
            const b = r.getBoundingClientRect();
            return b.bottom > box.top && b.top < box.bottom;
          })
          .map((r) => Number(r.getAttribute('data-seq'))),
      );
    });
  const serverRead = async () => (await api.channelByName(wid, c.name)).lastReadSeq as number;
  // 보이는 범위까지 읽음: 첫 안 읽은 메시지보다는 앞으로, 마지막 메시지보다는 앞에서 멈춘다
  await expect.poll(serverRead).toBeGreaterThanOrEqual(msgs[0]!.seq);
  const visible = await lastVisibleSeq();
  await expect.poll(serverRead).toBe(visible);
  expect(visible).toBeLessThan(msgs.at(-1)!.seq);
  const link = sidebar(alice).getByRole('link', { name: c.name, exact: true });
  await expect(link).toHaveAttribute('data-unread', 'true'); // 아직 안 읽은 메시지가 남았다
  // 맨 아래까지 내려가면 lastSeq까지 읽음
  await alice.getByRole('button', { name: /^↓/ }).click();
  await expect.poll(() => inViewport(alice, msgs.at(-1)!.text)).toBe(true);
  await expect.poll(serverRead).toBe(msgs.at(-1)!.seq);
  await expect(link).toHaveAttribute('data-unread', 'false');
});

test('NOTI-01 "여기부터 안 읽음으로 표시"로 읽음 위치를 되돌리고, Esc는 현재 대화방을 모두 읽음 처리한다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const bob = apiOf(await loginAs(browser, 'bob'));
  const wid = api.ws('sae-a').id;
  const [bobId] = await userIds(api, wid, ['bob']);
  const c = await createChannel(api, wid, uniqueName('qa-unread-mark'), [bobId!]);
  const msgs = await fill(bob, wid, c.id, 10);
  await api.readAll();
  await alice.bringToFront();
  await openUrl(alice, wid, c.id, c.name);
  const link = sidebar(alice).getByRole('link', { name: c.name, exact: true });
  await expect(link).toHaveAttribute('data-unread', 'false');
  const target = msgs[6]!;
  const row = messageRow(alice, target.text);
  await row.hover();
  await row.getByRole('button', { name: '더보기' }).click();
  await alice.getByRole('menuitem', { name: '여기부터 안 읽음으로 표시' }).click();
  await expect(
    alice.getByRole('status').filter({ hasText: '여기부터 안 읽음으로 표시했습니다.' }),
  ).toBeVisible();
  await expect(link).toHaveAttribute('data-unread', 'true');
  // "새 메시지" 구분선이 그 메시지 바로 앞으로 옮겨 간다
  const sep = alice.getByRole('separator', { name: '새 메시지' });
  await expect(sep).toBeVisible();
  expect((await sep.boundingBox())!.y).toBeLessThan((await row.boundingBox())!.y);
  expect((await sep.boundingBox())!.y).toBeGreaterThan(
    (await messageRow(alice, msgs[5]!.text).boundingBox())!.y,
  );
  // 서버에도 저장됐다 (seq - 1). 보고 있어도 자동으로 다시 읽음 처리하지 않는다
  await expect
    .poll(async () => (await api.channelByName(wid, c.name)).lastReadSeq)
    .toBe(target.seq - 1);
  await expect(link).toHaveAttribute('data-unread', 'true');
  // Esc: 현재 대화방 모두 읽음 (작성기에 포커스가 있을 때)
  await composer(alice).click();
  await alice.keyboard.press('Escape');
  await expect(link).toHaveAttribute('data-unread', 'false');
  await expect.poll(async () => (await api.channelByName(wid, c.name)).hasUnread).toBe(false);
});

test('NOTI-01 Shift+Esc는 워크스페이스 전체를 모두 읽음 처리한다', async ({ browser }) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const bob = apiOf(await loginAs(browser, 'bob'));
  const wid = api.ws('sae-a').id;
  // bob과 alice가 함께 있는 채널 3곳(#general 제외)
  const bobBoot = (await bob.call('GET', `/workspaces/${wid}/bootstrap`)).body.channels;
  const aliceBoot = (await api.call('GET', `/workspaces/${wid}/bootstrap`)).body.channels;
  const shared = bobBoot
    .filter((c: any) => c.type === 'public' && !c.isGeneral && !c.muted)
    .filter((c: any) => aliceBoot.some((x: any) => x.id === c.id && !x.muted))
    .slice(0, 3);
  expect(shared).toHaveLength(3);
  for (const ch of shared) await bob.send(wid, ch.id, unique('전체 읽음'));
  const [aliceId] = await userIds(bob, wid, ['alice']);
  const dm = (await bob.call('POST', `/workspaces/${wid}/conversations/dm`, { userIds: [aliceId] }))
    .body;
  await bob.send(wid, dm.id, unique('DM 전체 읽음'));
  // 대화방(채널·DM)만 센다. 사이드바 위의 "스레드"·"Activity" 항목은 대화방이 아니다
  const unread = sidebar(alice)
    .getByRole('region', { name: /^(채널|다이렉트 메시지)$/ })
    .locator('a[data-unread="true"]');
  await expect(unread).toHaveCount(4, { timeout: 3_000 });
  await composer(alice).click();
  await alice.keyboard.press('Shift+Escape');
  await expect(
    alice.getByRole('status').filter({ hasText: '모든 대화방을 읽음으로 표시했습니다.' }),
  ).toBeAttached();
  await expect(unread).toHaveCount(0);
  await expect(sidebar(alice).getByText('안 읽은 메시지 있음')).toHaveCount(0);
  // 서버에도 반영: 새로고침해도 안 읽음이 없다
  await expect
    .poll(
      async () =>
        (await api.call('GET', `/workspaces/${wid}/bootstrap`)).body.channels.filter(
          (c: { hasUnread: boolean }) => c.hasUnread,
        ).length,
    )
    .toBe(0);
  await alice.reload();
  await expect(heading(alice, 'general')).toBeVisible();
  await expect(unread).toHaveCount(0);
});
