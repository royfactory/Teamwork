import { request as pwRequest, type Page } from '@playwright/test';
import { apiOnly, join, putUpload, tempUser, testWorkspace } from './adm';
import { file, pdf, png } from './files';
import { apiLogin, expect, newContext, PASSWORD, test, unique } from './helpers';

// ADM-04 전송 보안: 보안 헤더(CSP·nosniff·HSTS), 쿠키 속성, CSRF(Origin) — 개발 서버(5173)와
// 하위 경로 프록시 빌드(serve-proxied, 5180)에서. 5180이 떠 있지 않으면 해당 테스트는 건너뛴다

const PROXIED = (
  process.env.WEAVE_E2E_PROXIED_URL ?? 'http://localhost:5180/code/ports/5180'
).replace(/\/$/, '');
const API = process.env.WEAVE_E2E_API_URL ?? 'http://localhost:4000';

async function proxiedUp() {
  const ctx = await pwRequest.newContext();
  try {
    return (await ctx.get(`${PROXIED}/`, { timeout: 5_000 })).ok();
  } catch {
    return false;
  } finally {
    await ctx.dispose();
  }
}
const loginBody = { email: 'zack@sae-a.test', password: PASSWORD };

test('ADM-04 5180(serve-proxied) 문서·정적 파일·API 응답에 CSP와 보안 헤더가 붙는다 (HSTS는 HTTPS 앞단일 때만)', async () => {
  test.skip(!(await proxiedUp()), `${PROXIED} 가 떠 있지 않음`);
  const ctx = await pwRequest.newContext();
  try {
    const doc = await ctx.get(`${PROXIED}/`);
    const h = doc.headers();
    const csp = h['content-security-policy'] ?? '';
    for (const d of [
      "default-src 'self'",
      "script-src 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ])
      expect(csp, `CSP: ${d}`).toContain(d);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['referrer-policy']).toBeTruthy();
    expect(h['strict-transport-security']).toBeUndefined(); // 평문 HTTP에는 붙이지 않는다
    // HTTPS 앞단(CloudFront)이 알려 주면 HSTS
    const https = await ctx.get(`${PROXIED}/`, { headers: { 'x-forwarded-proto': 'https' } });
    expect(https.headers()['strict-transport-security']).toMatch(
      /max-age=31536000; includeSubDomains/,
    );
    expect(https.headers()['content-security-policy']).toContain('upgrade-insecure-requests');
    // 정적 파일
    const script = /<script[^>]+src="([^"]+\.js)"/.exec(await doc.text())?.[1];
    expect(script).toBeTruthy();
    const js = await ctx.get(new URL(script!, `${PROXIED}/`).toString());
    expect(js.status()).toBe(200);
    expect(js.headers()['x-content-type-options']).toBe('nosniff');
    // 프록시를 거친 API
    const health = await ctx.get(`${PROXIED}/api/v1/health`);
    expect(health.status()).toBe(200);
    expect(health.headers()['x-content-type-options']).toBe('nosniff');
    expect(health.headers()['content-security-policy']).toContain("default-src 'none'");
    expect(health.headers()['cache-control']).toBe('no-store');
  } finally {
    await ctx.dispose();
  }
});

test('ADM-04 Refresh 쿠키는 HttpOnly·SameSite·좁은 Path, 다른 Origin의 로그인·갱신은 403(CSRF)', async () => {
  const ctx = await pwRequest.newContext();
  try {
    for (const base of [API, 'http://localhost:5173']) {
      const ok = await ctx.post(`${base}/api/v1/auth/login`, {
        data: loginBody,
        headers: { origin: 'http://localhost:5173' },
      });
      expect(ok.status(), base).toBe(200);
      const cookie =
        ok.headersArray().find((x) => x.name.toLowerCase() === 'set-cookie')?.value ?? '';
      expect(cookie).toMatch(/^weave_rt=/);
      expect(cookie).toMatch(/;\s*HttpOnly/i);
      expect(cookie).toMatch(/;\s*SameSite=(Lax|Strict)/i);
      expect(cookie).toMatch(/;\s*Path=\/api\/v1\/auth/);
      // Secure는 WEAVE_COOKIE_SECURE를 따른다(개발 .env=false, 운영은 켜지 않으면 기동 거부 — config.test.ts)
      test.info().annotations.push({
        type: 'cookie',
        description: `${base}: ${cookie.replace(/weave_rt=[^;]+/, 'weave_rt=…')}`,
      });
      expect((await ok.json()).accessToken).toBeTruthy();
      // 본문 토큰은 쿠키로 주지 않는다
      expect(cookie).not.toMatch(/access/i);

      const evil = await ctx.post(`${base}/api/v1/auth/login`, {
        data: loginBody,
        headers: { origin: 'https://evil.example' },
      });
      expect(evil.status(), `${base} 다른 Origin 로그인`).toBe(403);
      const evilSite = await ctx.post(`${base}/api/v1/auth/login`, {
        data: loginBody,
        headers: { 'sec-fetch-site': 'cross-site' },
      });
      expect(evilSite.status(), `${base} cross-site 로그인`).toBe(403);
      const evilRefresh = await ctx.post(`${base}/api/v1/auth/refresh`, {
        headers: { origin: 'https://evil.example' },
      });
      expect(evilRefresh.status(), `${base} 다른 Origin 갱신`).toBe(403);
    }
  } finally {
    await ctx.dispose();
  }
});

test('ADM-04 브라우저(Origin 자동)로 다른 사이트에서 로그인 요청을 보내면 403이고 쿠키가 생기지 않는다', async ({
  browser,
}) => {
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  // about:blank(다른 출처)에서 fetch → 브라우저가 Origin: null 을 붙인다
  await page.goto('data:text/html,<p>evil</p>');
  const status = await page.evaluate(async (url) => {
    try {
      const r = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ email: 'zack@sae-a.test', password: 'weave-dev-1234' }),
      });
      return r.status;
    } catch {
      return -1; // CORS로 응답을 못 읽음 (요청은 서버에 갔을 수 있다)
    }
  }, `${API}/api/v1/auth/login`);
  expect(status === 403 || status === -1).toBe(true);
  expect((await ctx.cookies(API)).filter((c) => c.name === 'weave_rt')).toEqual([]);
});

/** CSP 위반을 모은다 (securitypolicyviolation 이벤트 + 콘솔) */
async function collectCsp(page: Page) {
  const out: string[] = [];
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { __csp: string[] }).__csp ??= [];
      (window as unknown as { __csp: string[] }).__csp.push(
        `${e.violatedDirective} ${e.blockedURI}`,
      );
    });
  });
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) out.push(m.text());
  });
  return async () => [
    ...out,
    ...((await page.evaluate(
      () => (window as unknown as { __csp?: string[] }).__csp ?? [],
    )) as string[]),
  ];
}

test('ADM-04 5180에서 로그인·메시지·WS·이미지 썸네일·PDF 미리보기(iframe 200 application/pdf)·아바타·아이콘이 CSP 위반 없이 동작한다', async ({
  browser,
}) => {
  test.skip(!(await proxiedUp()), `${PROXIED} 가 떠 있지 않음`);
  test.setTimeout(120_000);
  // 준비(5173 API): zack 소유 테스트 워크스페이스, 아바타가 있는 임시 사용자
  const zackApi = await apiOnly(browser, 'zack');
  const ws = await testWorkspace(zackApi);
  const handle = tempUser('QA 아바타');
  const helperCtx = await newContext(browser);
  const other = await apiLogin(helperCtx.request, handle);
  await join(other, ws.token);
  const avatarPng = png(64, 64, [10, 160, 60]);
  const prep = await other.call('POST', '/me/avatar', {
    size: avatarPng.length,
    mime: 'image/png',
  });
  expect(prep.status).toBeLessThan(300);
  await putUpload(helperCtx.request, prep.body.upload, avatarPng);
  expect(
    (await other.call('POST', '/me/avatar/complete', { uploadId: prep.body.uploadId })).status,
  ).toBeLessThan(300);
  await expect
    .poll(async () => !!(await other.call('GET', '/me')).body?.avatarUrls, { timeout: 20_000 })
    .toBe(true);
  // 워크스페이스 아이콘 (레일)
  const iconPng = png(96, 96, [0, 119, 200]);
  const iconPrep = await zackApi.call('POST', `/workspaces/${ws.id}/icon`, {
    size: iconPng.length,
    mime: 'image/png',
  });
  expect(iconPrep.status).toBeLessThan(300);
  await putUpload(helperCtx.request, iconPrep.body.upload, iconPng);
  expect(
    (
      await zackApi.call('POST', `/workspaces/${ws.id}/icon/complete`, {
        uploadId: iconPrep.body.uploadId,
      })
    ).status,
  ).toBeLessThan(300);
  await expect
    .poll(
      async () =>
        !!(await zackApi.call('GET', `/workspaces/${ws.id}`)).body?.iconUrls ||
        !!(await zackApi.call('GET', `/workspaces/${ws.id}`)).body?.workspace?.iconUrls,
      { timeout: 20_000 },
    )
    .toBe(true);
  const hello = unique('adm04 아바타 메시지');
  await other.send(ws.id, ws.generalId, hello);

  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  const violations = await collectCsp(page);
  const sockets: string[] = [];
  page.on('websocket', (s) => sockets.push(s.url()));
  // 로그인 (화면)
  await page.goto(`${PROXIED}/`);
  await page.getByLabel('이메일').fill('zack@sae-a.test');
  await page.getByLabel('비밀번호').fill(PASSWORD);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'general' })).toBeVisible({
    timeout: 20_000,
  });
  await page.goto(`${PROXIED}/w/${ws.id}/c/${ws.generalId}`);
  await expect(page.getByRole('heading', { level: 2, name: 'general' })).toBeVisible({
    timeout: 20_000,
  });
  const log = page.getByTestId('message-list');
  const icon = page
    .getByRole('navigation', { name: '워크스페이스' })
    .getByRole('link', { name: new RegExp(`^${ws.name}`) })
    .locator('img');
  await expect
    .poll(() => icon.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), {
      timeout: 20_000,
    })
    .toBeGreaterThan(0);
  // 아바타
  const avatar = log.getByRole('article').filter({ hasText: hello }).locator('img').first();
  await expect
    .poll(() => avatar.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), {
      timeout: 20_000,
    })
    .toBeGreaterThan(0);
  // WS: 다른 사람이 보낸 메시지가 실시간으로
  const live = unique('adm04 실시간');
  await other.send(ws.id, ws.generalId, live);
  await expect(log.getByText(live)).toBeVisible({ timeout: 15_000 });
  expect(sockets.length).toBeGreaterThan(0);
  // 메시지 보내기 + 이미지·PDF 첨부
  const tag = Date.now().toString(36);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '파일 첨부' }).click();
  await (
    await chooser
  ).setFiles([
    file(`shot-${tag}.png`, 'image/png', png(400, 300)),
    file(`doc-${tag}.pdf`, 'application/pdf', pdf()),
  ]);
  const attachList = page.getByRole('list', { name: '첨부 파일' });
  await expect(attachList.getByRole('listitem')).toHaveCount(2);
  await expect(attachList.getByRole('progressbar')).toHaveCount(0, { timeout: 30_000 });
  await page.getByRole('textbox', { name: '메시지 입력' }).click();
  await page.keyboard.type(`첨부 ${tag}`);
  await page.getByRole('button', { name: '보내기' }).click();
  const row = log.getByRole('article').filter({ hasText: `doc-${tag}.pdf` });
  await expect(row).toBeVisible({ timeout: 15_000 });
  const thumb = row
    .getByRole('img', { name: new RegExp(`shot-${tag}`) })
    .or(row.locator('img[src*="thumb"], img[alt*="shot"]'))
    .first();
  await expect
    .poll(() => thumb.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), {
      timeout: 30_000,
    })
    .toBeGreaterThan(0);
  // PDF 미리보기 iframe: 200 application/pdf
  const pdfResp = page.waitForResponse(
    (r) =>
      r.request().resourceType() === 'document' &&
      /\.pdf|application\/pdf/.test(r.url() + (r.headers()['content-type'] ?? '')),
    { timeout: 20_000 },
  );
  await row.getByRole('button', { name: `미리보기: doc-${tag}.pdf` }).click();
  const viewer = page.getByRole('dialog');
  await expect(viewer.locator('iframe, embed, object')).toHaveCount(1);
  const r = await pdfResp;
  expect(r.status()).toBe(200);
  expect(r.headers()['content-type']).toContain('application/pdf');
  test.info().annotations.push({ type: 'pdf', description: r.url().split('?')[0]! });
  test.info().annotations.push({ type: 'ws', description: sockets[0]!.split('?')[0]! });
  await page.keyboard.press('Escape');

  expect(await violations(), 'CSP 위반').toEqual([]);
});
