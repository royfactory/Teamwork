import type { Browser, Page } from '@playwright/test';
import { exe, file, gif, mp4, pdf, png, svg } from './files';
import {
  apiOf,
  composer,
  createChannel,
  expect,
  loginAs,
  messageLog,
  sql,
  test,
  uniqueName,
  userIds,
} from './helpers';

const heading = (page: Page, name: string | RegExp) =>
  page.getByRole('heading', { level: 2, name });
async function openUrl(page: Page, path: string, name: string | RegExp) {
  await page.goto(path);
  await expect(heading(page, name)).toBeVisible({ timeout: 15_000 });
}
async function room(browser: Browser, prefix: string, handles = ['alice', 'bob'], ctxOpts = {}) {
  const pages = await Promise.all(handles.map((h) => loginAs(browser, h, { context: ctxOpts })));
  const api = apiOf(pages[0]!);
  const wid = api.ws('sae-a').id;
  const ids = await userIds(api, wid, handles.slice(1));
  const c = await createChannel(api, wid, uniqueName(prefix), ids);
  for (const p of pages) await openUrl(p, `/w/${wid}/c/${c.id}`, c.name);
  return { pages, api, wid, c };
}
const attachList = (page: Page) => page.getByRole('list', { name: '첨부 파일' });
const sendBtn = (page: Page) => page.getByRole('button', { name: '보내기' });
async function attach(page: Page, files: ReturnType<typeof file>[]) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '파일 첨부' }).click();
  await (await chooser).setFiles(files);
}
/** 업로드가 모두 끝날 때까지(진행 막대가 사라지고 보내기가 켜짐) */
async function uploaded(page: Page, n: number) {
  await expect(attachList(page).getByRole('listitem')).toHaveCount(n);
  await expect(attachList(page).getByRole('progressbar')).toHaveCount(0, { timeout: 30_000 });
}
/** 페이지 안에서 File 목록을 담은 DataTransfer를 만든다 */
const dataTransfer = (page: Page, files: ReturnType<typeof file>[]) =>
  page.evaluateHandle(
    (fs) => {
      const dt = new DataTransfer();
      for (const f of fs) {
        const bytes = Uint8Array.from(atob(f.b64), (ch) => ch.charCodeAt(0));
        dt.items.add(new File([bytes], f.name, { type: f.mimeType }));
      }
      return dt;
    },
    files.map((f) => ({ name: f.name, mimeType: f.mimeType, b64: f.buffer.toString('base64') })),
  );

// ───────────────────────────── FILE-01 업로드
test('FILE-01 📎 버튼·드래그&드롭·클립보드 붙여넣기 세 가지로 올리고, 메시지 본문과 함께 보낸다 (Presigned URL로 스토리지에 직접)', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { pages } = await room(browser, 'qa-upload3');
  const [alice, bob] = pages as [Page, Page];
  const puts: string[] = [];
  alice.on('request', (r) => {
    if (r.method() === 'PUT') puts.push(r.url());
  });
  const tag = Date.now().toString(36);
  // 1) 📎 버튼
  await attach(alice, [file(`btn-${tag}.png`, 'image/png', png(120, 80))]);
  // 2) 드래그&드롭: 대화방 화면 전체가 드롭 영역
  const dt = await dataTransfer(alice, [file(`drop-${tag}.pdf`, 'application/pdf', pdf())]);
  const area = messageLog(alice);
  await area.dispatchEvent('dragenter', { dataTransfer: dt });
  await expect(alice.getByText('여기에 놓아 업로드')).toBeVisible();
  await area.dispatchEvent('dragover', { dataTransfer: dt });
  await area.dispatchEvent('drop', { dataTransfer: dt });
  await expect(alice.getByText('여기에 놓아 업로드')).toBeHidden();
  // 3) 클립보드 붙여넣기 (스크린샷처럼 이름 없는 이미지)
  await composer(alice).click();
  const clip = await dataTransfer(alice, [file(`paste-${tag}.png`, 'image/png', png(64, 64))]);
  await composer(alice).evaluate((el, d) => {
    el.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData: d as DataTransfer,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, clip);
  await uploaded(alice, 3);
  // Presigned URL: 파일 바이트는 API가 아니라 스토리지로 직접 간다
  expect(puts.length).toBeGreaterThanOrEqual(3);
  for (const u of puts) {
    expect(u).not.toContain('/api/v1/');
    expect(u).toMatch(/X-Amz-Signature=|Signature=/);
  }
  await composer(alice).click();
  await alice.keyboard.type(`세 가지 업로드 ${tag}`);
  await alice.keyboard.press('Enter');
  const row = messageLog(bob)
    .getByRole('article')
    .filter({ hasText: `세 가지 업로드 ${tag}` });
  await expect(row).toBeVisible({ timeout: 5_000 });
  await expect(
    row
      .getByRole('button', { name: `이미지 열기: btn-${tag}.png` })
      .or(row.getByRole('button', { name: new RegExp(`btn-${tag}`) }))
      .first(),
  ).toBeVisible();
  await expect(row.getByRole('link', { name: `다운로드: drop-${tag}.pdf` })).toBeVisible();
  await expect(row.getByRole('button', { name: /이미지 열기: |외 이미지/ })).toHaveCount(2);
  await expect(attachList(alice)).toHaveCount(0);
});

test('FILE-01 한 번에 최대 10개, 업로드한 파일은 입력창 위에 쌓이고, 메시지 없이 파일만 보낼 수도 있다', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { pages } = await room(browser, 'qa-upload10');
  const [alice, bob] = pages as [Page, Page];
  const tag = Date.now().toString(36);
  const eleven = Array.from({ length: 11 }, (_, i) =>
    file(`f${i}-${tag}.txt`, 'text/plain', Buffer.from(`파일 ${i}`)),
  );
  await attach(alice, eleven);
  await expect(
    alice.getByText(`f10-${tag}.txt: 한 메시지에 10개까지 첨부할 수 있습니다.`),
  ).toBeAttached();
  await uploaded(alice, 10);
  // 입력창 위에 쌓인다
  const listBox = (await attachList(alice).boundingBox())!;
  const editorBox = (await composer(alice).boundingBox())!;
  expect(Math.abs(listBox.y - editorBox.y)).toBeLessThan(400);
  // 본문 없이 보내기
  await expect(sendBtn(alice)).toBeEnabled();
  await sendBtn(alice).click();
  const row = messageLog(bob)
    .getByRole('article')
    .filter({ hasText: `f0-${tag}.txt` });
  await expect(row).toBeVisible({ timeout: 5_000 });
  await expect(row.getByRole('link', { name: /^다운로드: f\d-/ })).toHaveCount(10);
});

test('FILE-01 파일 하나의 크기 제한은 워크스페이스 설정(기본 100MB)을 따르고, 넘으면 업로드 전에 거절하고 이유를 보여준다', async ({
  browser,
}) => {
  const zack = await loginAs(browser, 'zack');
  const api = apiOf(zack);
  expect(
    (await api.call('GET', `/workspaces/${api.ws('sae-a').id}/bootstrap`)).body.limits
      .maxFileSizeMb,
  ).toBe(100);
  const tag = Date.now().toString(36);
  const ws = (
    await api.call('POST', '/workspaces', { name: `QA 한도 ${tag}`, slug: `qa-lim-${tag}` })
  ).body.workspace;
  sql(
    `UPDATE workspaces SET settings = jsonb_set(settings, '{maxFileSizeMb}', '1') WHERE id = '${ws.id}'`,
  );
  await openUrl(zack, `/w/${ws.id}`, 'general');
  const posts: string[] = [];
  zack.on('request', (r) => {
    if (r.method() === 'POST' && /\/files$/.test(r.url())) posts.push(r.url());
    if (r.method() === 'PUT') posts.push(r.url());
  });
  await attach(zack, [
    file(`big-${tag}.bin`, 'application/octet-stream', Buffer.alloc(2 * 1024 * 1024, 1)),
  ]);
  await expect(
    zack.getByText(`big-${tag}.bin: 1MB보다 큰 파일은 올릴 수 없습니다.`),
  ).toBeAttached();
  await expect(attachList(zack)).toHaveCount(0);
  expect(posts).toEqual([]); // 올리기 전에 거절
  // 서버도 막는다
  const r = await api.call('POST', `/workspaces/${ws.id}/files`, {
    name: 'x.bin',
    size: 2 * 1024 * 1024,
    mime: 'application/octet-stream',
  });
  expect(r.status).toBe(413);
});

test('FILE-01 진행률을 표시하고 개별 취소할 수 있으며, 업로드가 끝나지 않은 파일이 있으면 전송 버튼을 비활성화한다', async ({
  browser,
}) => {
  const { pages } = await room(browser, 'qa-progress', ['alice']);
  const [alice] = pages as [Page];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await alice.route(/X-Amz-|Signature=/, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    // 스토리지 키에는 파일 이름이 없으므로 모든 PUT을 잡아 둔다
    await gate;
    await route.continue();
  });
  const tag = Date.now().toString(36);
  await attach(alice, [
    file(`slow-a-${tag}.bin`, 'application/octet-stream', Buffer.alloc(300_000, 2)),
    file(`slow-b-${tag}.bin`, 'application/octet-stream', Buffer.alloc(300_000, 3)),
  ]);
  const barA = attachList(alice).getByRole('progressbar', { name: `업로드 중: slow-a-${tag}.bin` });
  await expect(barA).toBeVisible();
  await expect(barA).toHaveAttribute('aria-valuenow', /\d+/);
  await composer(alice).click();
  await alice.keyboard.type('업로드 기다리기');
  await expect(sendBtn(alice)).toBeDisabled();
  await alice.keyboard.press('Enter');
  await expect(alice.getByText('업로드가 끝나면 보낼 수 있습니다.')).toBeVisible();
  // 하나만 취소
  await attachList(alice)
    .getByRole('button', { name: `업로드 취소: slow-a-${tag}.bin` })
    .click();
  await expect(attachList(alice).getByRole('listitem')).toHaveCount(1);
  release();
  await uploaded(alice, 1);
  await expect(sendBtn(alice)).toBeEnabled();
  await sendBtn(alice).click();
  const row = messageLog(alice).getByRole('article').filter({ hasText: '업로드 기다리기' });
  await expect(row.getByRole('link', { name: `다운로드: slow-b-${tag}.bin` })).toBeVisible();
  await expect(row.getByText(`slow-a-${tag}.bin`)).toHaveCount(0);
});

// ───────────────────────────── FILE-02 이미지
test('FILE-02 이미지는 최대 360px 썸네일로 보여주고, 비율대로 자리를 미리 잡아 화면이 밀리지 않으며, 처리가 끝나면 다른 사용자 화면에서도 썸네일로 바뀐다', async ({
  browser,
}) => {
  const { pages } = await room(browser, 'qa-thumb');
  const [alice, bob] = pages as [Page, Page];
  const tag = Date.now().toString(36);
  await attach(alice, [file(`wide-${tag}.png`, 'image/png', png(1600, 800))]);
  await uploaded(alice, 1);
  await sendBtn(alice).click();
  const tile = messageLog(bob).getByRole('button', { name: `이미지 열기: wide-${tag}.png` });
  await expect(tile).toBeVisible({ timeout: 5_000 });
  const box = (await tile.boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(360);
  expect(Math.abs(box.width / box.height - 2)).toBeLessThan(0.05); // 2:1 비율로 자리를 잡는다
  // 처리(Worker)가 끝나면 message.updated로 썸네일 이미지가 들어온다 (새로고침 없이)
  const img = tile.locator('img');
  await expect(img).toHaveAttribute('src', /.+/, { timeout: 15_000 });
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), {
      timeout: 15_000,
    })
    .toBeGreaterThan(0);
  const nat = await img.evaluate((el: HTMLImageElement) => el.naturalWidth);
  expect(nat).toBeLessThanOrEqual(1440); // 원본(1600)이 아니라 썸네일
  const after = (await tile.boundingBox())!;
  expect(Math.abs(after.height - box.height)).toBeLessThanOrEqual(1); // 이미지가 들어와도 높이가 그대로
});

test('FILE-02 이미지가 여러 장이면 격자로 놓고, 누르면 라이트박스(확대·축소, 같은 메시지 이미지 간 이동, 다운로드)가 열린다', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const { pages } = await room(browser, 'qa-lightbox', ['alice']);
  const [alice] = pages as [Page];
  const tag = Date.now().toString(36);
  await attach(alice, [
    file(`a-${tag}.png`, 'image/png', png(300, 200, [200, 0, 0])),
    file(`b-${tag}.png`, 'image/png', png(300, 200, [0, 200, 0])),
    file(`c-${tag}.png`, 'image/png', png(300, 200, [0, 0, 200])),
  ]);
  await uploaded(alice, 3);
  await sendBtn(alice).click();
  const a = messageLog(alice).getByRole('button', { name: `이미지 열기: a-${tag}.png` });
  const b = messageLog(alice).getByRole('button', { name: `이미지 열기: b-${tag}.png` });
  await expect(a).toBeVisible({ timeout: 5_000 });
  const ab = (await a.boundingBox())!;
  const bb = (await b.boundingBox())!;
  expect(Math.abs(ab.y - bb.y)).toBeLessThan(2); // 같은 줄(격자)
  expect(bb.x).toBeGreaterThan(ab.x);
  await a.click();
  const box = alice.getByRole('dialog');
  await expect(box).toBeVisible();
  await expect(box).toContainText('1 / 3');
  await box.getByRole('button', { name: '다음 이미지' }).click();
  await expect(box).toContainText('2 / 3');
  await alice.keyboard.press('ArrowRight');
  await expect(box).toContainText('3 / 3');
  await box.getByRole('button', { name: '이전 이미지' }).click();
  await expect(box).toContainText('2 / 3');
  await expect(box.getByRole('button', { name: '축소 (지금 100%)' })).toBeDisabled();
  await box.getByRole('button', { name: '확대 (지금 100%)' }).click();
  const zoomOut = box.getByRole('button', { name: /^축소 \(지금 \d+%\)$/ });
  await expect(zoomOut).toBeEnabled();
  await expect(zoomOut).not.toHaveAccessibleName('축소 (지금 100%)');
  await zoomOut.click();
  await expect(box.getByRole('button', { name: '축소 (지금 100%)' })).toBeDisabled();
  // 확대 중에는 PageUp/PageDown으로 이미지를 넘긴다 (넘기면 배율은 처음으로)
  await box.getByRole('button', { name: '확대 (지금 100%)' }).click();
  await alice.keyboard.press('PageDown');
  await expect(box).toContainText('3 / 3');
  const dl = box.getByRole('link', { name: '다운로드' });
  await expect(dl).toHaveAttribute('href', /.+/);
  await box.getByRole('button', { name: '닫기' }).click();
  await expect(box).toHaveCount(0);
});

test('FILE-02 GIF는 기본으로 재생하고, OS "동작 줄이기"가 켜져 있으면 정지 상태로 보여준다', async ({
  browser,
}) => {
  const tag = Date.now().toString(36);
  const { pages, wid, c } = await room(browser, 'qa-gif', ['alice']);
  const [alice] = pages as [Page];
  await attach(alice, [file(`anim-${tag}.gif`, 'image/gif', gif())]);
  await uploaded(alice, 1);
  await sendBtn(alice).click();
  await expect(
    messageLog(alice).getByRole('button', { name: `이미지 열기: anim-${tag}.gif` }),
  ).toBeVisible({ timeout: 5_000 });
  // 재생 토글(aria-pressed): 기본은 재생 중
  await expect(
    messageLog(alice).getByRole('button', { name: `GIF 재생: anim-${tag}.gif` }),
  ).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
  // 동작 줄이기
  const reduced = await loginAs(browser, 'alice', {
    context: { reducedMotion: 'reduce' },
    readAll: false,
  });
  await openUrl(reduced, `/w/${wid}/c/${c.id}`, c.name);
  const play = messageLog(reduced).getByRole('button', { name: `GIF 재생: anim-${tag}.gif` });
  await expect(play).toHaveAttribute('aria-pressed', 'false', { timeout: 15_000 }); // 정지 상태
  await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'true'); // 누르면 재생
});

// ───────────────────────────── FILE-03 일반 파일
test('FILE-03 파일 카드에 형식 아이콘·파일명·크기·다운로드, 다운로드 URL은 요청할 때마다 5분짜리 서명 URL, PDF·동영상은 내장 뷰어로 미리 본다', async ({
  browser,
}) => {
  const { pages } = await room(browser, 'qa-filecard');
  const [alice, bob] = pages as [Page, Page];
  const tag = Date.now().toString(36);
  await attach(alice, [
    file(`보고서-${tag}.pdf`, 'application/pdf', pdf()),
    file(`clip-${tag}.mp4`, 'video/mp4', mp4()),
    file(`notes-${tag}.txt`, 'text/plain', Buffer.from('메모 '.repeat(500))),
  ]);
  await uploaded(alice, 3);
  await sendBtn(alice).click();
  const row = messageLog(bob)
    .getByRole('article')
    .filter({ hasText: `보고서-${tag}.pdf` });
  await expect(row).toBeVisible({ timeout: 5_000 });
  await expect(row).toContainText(/\d+(\.\d+)?\s?(B|KB)/); // 크기
  await expect(row.locator('svg').first()).toBeVisible(); // 형식 아이콘
  const dl = row.getByRole('link', { name: `다운로드: notes-${tag}.txt` });
  const href1 = await dl.getAttribute('href');
  expect(href1).toMatch(/X-Amz-Expires=300\b/);
  // 미리보기: PDF
  await row.getByRole('button', { name: `미리보기: 보고서-${tag}.pdf` }).click();
  const viewer = bob.getByRole('dialog');
  await expect(viewer.locator('iframe, embed, object')).toHaveCount(1);
  await bob.keyboard.press('Escape');
  // 미리보기: 동영상
  await row.getByRole('button', { name: `미리보기: clip-${tag}.mp4` }).click();
  await expect(bob.getByRole('dialog').locator('video')).toHaveCount(1);
  await bob.keyboard.press('Escape');
  // 다운로드는 attachment
  const res = await bob.request.get(
    href1!.startsWith('http') ? href1! : new URL(href1!, bob.url()).toString(),
  );
  expect(res.status()).toBe(200);
  expect(res.headers()['content-disposition'] ?? '').toMatch(/^attachment/);
});

// ───────────────────────────── FILE-04 대화방 파일 목록
test('FILE-04 채널 정보의 "파일" 탭에 그 대화방 파일을 최신순으로 보여주고, 누르면 원본 메시지로 이동한다', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const { pages } = await room(browser, 'qa-chfiles', ['alice']);
  const [alice] = pages as [Page];
  const tag = Date.now().toString(36);
  for (const n of ['first', 'second']) {
    await attach(alice, [file(`${n}-${tag}.txt`, 'text/plain', Buffer.from(n))]);
    await uploaded(alice, 1);
    await composer(alice).click();
    await alice.keyboard.type(`${n} 메시지`);
    await alice.keyboard.press('Enter');
    await expect(messageLog(alice).getByText(`${n} 메시지`)).toBeVisible();
  }
  await alice.getByRole('button', { name: '채널 정보' }).click();
  const info = alice.getByRole('dialog', { name: '채널 정보' });
  await info.getByRole('tab', { name: '파일' }).click();
  const jumps = info.getByRole('button', { name: /^원본 메시지로 이동: / });
  await expect(jumps.first()).toHaveAccessibleName(`원본 메시지로 이동: second-${tag}.txt`);
  await expect(jumps.nth(1)).toHaveAccessibleName(`원본 메시지로 이동: first-${tag}.txt`);
  await jumps.nth(1).click();
  await expect(info).toHaveCount(0);
  const first = messageLog(alice).getByRole('article').filter({ hasText: 'first 메시지' });
  await expect(first).toBeVisible();
  await expect(first).toHaveAttribute('data-highlighted', 'true');
});

// ───────────────────────────── FILE-05 삭제
test('FILE-05 본문이 있는 메시지에서는 첨부만 따로 지울 수 있고(다른 사람 화면에서도 사라짐), MSG-06 메시지를 지우면 첨부도 지워진다', async ({
  browser,
}) => {
  const { pages, api, wid, c } = await room(browser, 'qa-filedel');
  const [alice, bob] = pages as [Page, Page];
  const tag = Date.now().toString(36);
  await attach(alice, [
    file(`keep-${tag}.txt`, 'text/plain', Buffer.from('k')),
    file(`drop-${tag}.txt`, 'text/plain', Buffer.from('d')),
  ]);
  await uploaded(alice, 2);
  await composer(alice).click();
  await alice.keyboard.type(`본문 있음 ${tag}`);
  await alice.keyboard.press('Enter');
  const rowA = messageLog(alice)
    .getByRole('article')
    .filter({ hasText: `본문 있음 ${tag}` });
  const rowB = messageLog(bob)
    .getByRole('article')
    .filter({ hasText: `본문 있음 ${tag}` });
  await expect(rowB.getByRole('link', { name: `다운로드: drop-${tag}.txt` })).toBeVisible({
    timeout: 5_000,
  });
  await rowA.hover();
  await rowA.getByRole('button', { name: `첨부 삭제: drop-${tag}.txt` }).click();
  const confirm = alice.getByRole('dialog', { name: '첨부를 삭제할까요?' });
  await expect(confirm).toContainText(`drop-${tag}.txt`);
  await confirm.getByRole('button', { name: '첨부 삭제' }).click();
  await expect(rowA.getByText(`drop-${tag}.txt`)).toHaveCount(0);
  await expect(rowB.getByText(`drop-${tag}.txt`)).toHaveCount(0, { timeout: 5_000 });
  await expect(rowB.getByRole('link', { name: `다운로드: keep-${tag}.txt` })).toBeVisible();
  // 메시지 삭제 → 첨부도 삭제 (파일 목록에서 빠지고 URL도 주지 않는다)
  await rowA.hover();
  await rowA.getByRole('button', { name: '삭제', exact: true }).click();
  await alice
    .getByRole('dialog', { name: '메시지를 삭제할까요?' })
    .getByRole('button', { name: '삭제' })
    .click();
  await expect(messageLog(bob).getByText(`keep-${tag}.txt`)).toHaveCount(0, { timeout: 5_000 });
  const list = (await api.call('GET', `/workspaces/${wid}/channels/${c.id}/files`)).body;
  expect(JSON.stringify(list)).not.toContain(`keep-${tag}.txt`);
});

// ───────────────────────────── FILE-06 보안
test('FILE-06 확장자를 속인 실행 파일과 SVG는 미리보기를 막고, 다운로드는 Content-Disposition: attachment다', async ({
  browser,
}) => {
  const { pages } = await room(browser, 'qa-filesec', ['alice', 'bob']);
  const [alice, bob] = pages as [Page, Page];
  const tag = Date.now().toString(36);
  await attach(alice, [
    file(`photo-${tag}.png`, 'image/png', exe()),
    file(`logo-${tag}.svg`, 'image/svg+xml', svg()),
  ]);
  await uploaded(alice, 2);
  await sendBtn(alice).click();
  const row = messageLog(bob)
    .getByRole('article')
    .filter({ hasText: `photo-${tag}.png` });
  await expect(row).toBeVisible({ timeout: 5_000 });
  // 처리(실제 형식 확인)가 끝나면 이미지로 그리지 않고 카드 + 다운로드만
  await expect(row.getByRole('link', { name: `다운로드: photo-${tag}.png` })).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    row.getByRole('button', { name: new RegExp(`(이미지 열기|미리보기): photo-${tag}`) }),
  ).toHaveCount(0);
  await expect(
    row.getByRole('button', { name: new RegExp(`(이미지 열기|미리보기): logo-${tag}`) }),
  ).toHaveCount(0);
  await expect(row.locator('img[src*="logo"], svg image')).toHaveCount(0);
  for (const name of [`photo-${tag}.png`, `logo-${tag}.svg`]) {
    const href = await row.getByRole('link', { name: `다운로드: ${name}` }).getAttribute('href');
    const res = await bob.request.get(new URL(href!, bob.url()).toString());
    expect(res.headers()['content-disposition'] ?? '').toMatch(/^attachment/);
  }
});

test('FILE-06 이미지 EXIF 위치 정보는 썸네일을 만들 때 지운다', async () => {
  test.skip(
    true,
    '서버 통합 테스트로 대신: m3.test.ts "FILE-01 FILE-02 FILE-06 … 썸네일을 EXIF 없이 만든다" (E2E에서는 EXIF가 든 JPEG을 만들 도구가 없음)',
  );
});
