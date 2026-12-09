import type { Page, Request } from '@playwright/test';
import {
  apiOf,
  createChannel,
  expect,
  loginAs,
  messageLog,
  openChannel,
  test,
  unique,
  uniqueName,
} from './helpers';

// RT-03 WebSocket 폴백(03 §13 수치): WS 연결이 연속 3번 실패하면 GET /sync로 따라잡고(15초 간격),
// WS가 다시 열리면(ready) 멈춘다. 페이지 수준에서 WS를 막는다(CDP Network.setBlockedURLs — 핸드셰이크가 실패한다)

test.describe.configure({ timeout: 120_000 });

type Mode = 'pass' | 'refuse' | 'dropAfterOpen';
/**
 * 페이지 수준 WS 차단. refuse: 핸드셰이크 직후 바로 끊는다(서버에 닿지 않음),
 * dropAfterOpen: 열린 뒤 클라이언트의 subscribe를 받자마자 끊는다(ready를 받지 못함), pass: 실제 게이트웨이로
 * (CDP Network.setBlockedURLs는 WS 핸드셰이크를 막지 못해서 routeWebSocket을 쓴다)
 */
function wsGate(page: Page) {
  const gate = { mode: 'pass' as Mode };
  void page.routeWebSocket(/\/ws(\?|$)/, (ws) => {
    if (gate.mode === 'refuse') void ws.close({ code: 1006 });
    else if (gate.mode === 'dropAfterOpen') ws.onMessage(() => void ws.close({ code: 1011 }));
    else ws.connectToServer();
  });
  return gate;
}
const isSync = (r: Request) => new URL(r.url()).pathname === '/api/v1/sync';
const drop = (p: Page) =>
  p.evaluate(() =>
    (window as unknown as { __weaveRealtime: { drop(): void } }).__weaveRealtime.drop(),
  );

test('RT-03 WS가 3번 이어서 실패하면 /sync로 놓친 메시지를 받고, WS가 돌아오면 /sync를 멈춘다', async ({
  browser,
}) => {
  let gate!: ReturnType<typeof wsGate>;
  const alice = await loginAs(browser, 'alice', { beforeGoto: (p) => (gate = wsGate(p)) });
  const bob = await loginAs(browser, 'bob');
  const api = apiOf(bob);
  const wid = api.ws('sae-a').id;
  const ch = await createChannel(api, wid, uniqueName('rt03'), [apiOf(alice).userId]);
  await openChannel(alice, ch.name);

  const syncCalls: Request[] = [];
  alice.on('request', (r) => {
    if (isSync(r)) syncCalls.push(r);
  });
  gate.mode = 'refuse';
  await drop(alice);
  await expect(alice.getByText('연결 중… 다시 연결되면 놓친 메시지를 받아옵니다.')).toBeVisible();

  // 끊긴 동안 bob이 보낸 메시지 → 3번째 실패 뒤 첫 /sync(바로) 또는 다음 차례(15초)에 반영
  const missed = unique('rt03 놓친 메시지');
  await api.send(wid, ch.id, missed);
  await expect.poll(() => syncCalls.length, { timeout: 30_000 }).toBeGreaterThan(0);
  await expect(messageLog(alice).getByText(missed)).toBeVisible({ timeout: 20_000 });
  // 커서가 URL에 실린다 (워크스페이스별 커서)
  expect(new URL(syncCalls[0]!.url()).searchParams.get('cursors')).toContain(wid);
  // WS는 계속 막혀 있다(배너 유지) → 폴백으로 받은 것
  await expect(alice.getByText('연결 중… 다시 연결되면 놓친 메시지를 받아옵니다.')).toBeVisible();

  // 15초 간격으로 다시 부른다: 다음 /sync가 오고, 두 호출 사이는 15초 근처
  const t0 = Date.now();
  await alice.waitForRequest(isSync, { timeout: 25_000 });
  expect(Date.now() - t0).toBeLessThan(20_000);

  // WS 복구 → ready → 배너가 사라지고 /sync를 멈춘다
  gate.mode = 'pass';
  await expect(alice.getByText('연결 중… 다시 연결되면 놓친 메시지를 받아옵니다.')).toBeHidden({
    timeout: 40_000,
  });
  const live = unique('rt03 복구 뒤 실시간');
  await api.send(wid, ch.id, live);
  await expect(messageLog(alice).getByText(live)).toBeVisible();
  const after = syncCalls.length;
  // 15초 간격보다 길게(20초) 기다려도 /sync가 더 오지 않는다
  await expect(alice.waitForRequest(isSync, { timeout: 20_000 })).rejects.toThrow(/Timeout/);
  expect(syncCalls.length).toBe(after);
});

test('RT-03 RT-04 WS가 열리자마자(ready 전) 끊기는 경우도 연속 실패로 보고, 백오프를 늘리며 /sync로 따라잡는다', async ({
  browser,
}) => {
  // 프록시가 업그레이드는 받아 놓고 곧바로 끊는 경우 (ready를 한 번도 받지 못한다)
  let gate!: ReturnType<typeof wsGate>;
  const alice = await loginAs(browser, 'alice', { beforeGoto: (p) => (gate = wsGate(p)) });
  const bob = await loginAs(browser, 'bob');
  const api = apiOf(bob);
  const wid = api.ws('sae-a').id;
  const ch = await createChannel(api, wid, uniqueName('rt03b'), [apiOf(alice).userId]);
  await openChannel(alice, ch.name);
  // 티켓 응답(성공/실패)과 첫 /sync 시점을 기록한다
  const tickets: Array<{ at: number; status: number }> = [];
  let firstSyncAt = 0;
  alice.on('response', (r) => {
    const path = new URL(r.url()).pathname;
    if (path === '/api/v1/realtime/ticket') tickets.push({ at: Date.now(), status: r.status() });
  });
  alice.on('request', (r) => {
    if (isSync(r) && !firstSyncAt) firstSyncAt = Date.now();
  });
  gate.mode = 'dropAfterOpen';
  await drop(alice);
  const missed = unique('rt03 열리자마자 끊김');
  await api.send(wid, ch.id, missed);
  await alice.waitForRequest(isSync, { timeout: 40_000 });
  await expect(messageLog(alice).getByText(missed)).toBeVisible({ timeout: 20_000 });
  // 폴백은 WS 실패 3번으로 시작해야 한다 — 티켓 API가 거부(429 등)되기 시작해서가 아니라
  const okBeforeSync = tickets.filter((t) => t.at < firstSyncAt && t.status < 300).length;
  const failedBeforeSync = tickets.filter((t) => t.at < firstSyncAt && t.status >= 300).length;
  expect(
    { okBeforeSync, failedBeforeSync },
    `티켓 ${JSON.stringify(tickets.map((t) => t.status))}`,
  ).toEqual({ okBeforeSync: expect.any(Number), failedBeforeSync: 0 });
  expect(okBeforeSync).toBeLessThanOrEqual(4);
  gate.mode = 'pass';
});
