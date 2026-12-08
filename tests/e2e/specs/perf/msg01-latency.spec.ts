// MSG-01 성능: 같은 대화방을 보고 있는 다른 멤버 화면에 메시지가 나타나기까지의 지연 (p95 ≤ 300ms)
// 실행: WEAVE_E2E_PERF=1 pnpm exec playwright test specs/perf/msg01-latency.spec.ts
// 측정 구간: 보내는 쪽이 POST를 시작한 시각 → 받는 쪽 브라우저의 메시지 목록(DOM)에 글자가 나타난 시각.
// 같은 기기의 시계를 쓰므로(Node와 브라우저 모두 Date.now) 시계 차이는 없다.

import { randomUUID } from 'node:crypto';
import {
  apiOf,
  clearRateLimits,
  createChannel,
  doc,
  expect,
  loginAs,
  test,
  uniqueName,
  userIds,
} from '../helpers';

test.skip(!process.env.WEAVE_E2E_PERF, 'WEAVE_E2E_PERF=1 일 때만 실행한다');

const COUNT = Number(process.env.WEAVE_E2E_PERF_COUNT ?? 150);
const GAP_MS = 220; // 사용자당 초당 5건 한도 아래 (약 4.5건/초)
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
};

test('MSG-01 같은 대화방을 보고 있는 다른 멤버에게 p95 300ms 안에 메시지가 나타난다', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const receivers = await Promise.all(['alice', 'carol', 'dave'].map((h) => loginAs(browser, h)));
  const bobPage = await loginAs(browser, 'bob');
  const bob = apiOf(bobPage);
  const wid = bob.ws('sae-a').id;
  const members = await userIds(bob, wid, ['alice', 'carol', 'dave']);
  const c = await createChannel(bob, wid, uniqueName('perf-latency'), members);
  for (const p of receivers) {
    await p.bringToFront();
    await p.goto(`/w/${wid}/c/${c.id}`);
    await expect(p.getByRole('heading', { level: 2, name: c.name })).toBeVisible();
    // 메시지 목록에 "LAT-<번호>-" 글자가 처음 나타난 시각을 기록한다
    await p.evaluate(() => {
      const seen: Record<string, number> = {};
      (window as unknown as { __seen: typeof seen }).__seen = seen;
      const log = document.querySelector('[role="log"]')!;
      new MutationObserver(() => {
        const now = Date.now();
        for (const m of log.textContent!.matchAll(/LAT-(\d+)-/g)) seen[m[1]!] ??= now;
      }).observe(log, { childList: true, subtree: true, characterData: true });
    });
  }

  const sentAt: number[] = [];
  const postMs: number[] = [];
  for (let i = 0; i < COUNT; i++) {
    clearRateLimits(`rl:msg:${bob.userId}`);
    const t0 = Date.now();
    sentAt[i] = t0;
    // send()는 5건마다 docker exec로 한도를 비우므로 측정 구간에서 빼고 직접 POST한다
    const r = await bob.call('POST', `/workspaces/${wid}/channels/${c.id}/messages`, {
      clientMsgId: randomUUID(),
      contentJson: doc(`LAT-${i}- 지연 측정`),
    });
    expect(r.status).toBe(201);
    postMs[i] = Date.now() - t0;
    const wait = GAP_MS - (Date.now() - t0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }

  const all: number[] = [];
  const rows: string[] = [];
  for (const [idx, p] of receivers.entries()) {
    await expect
      .poll(() => p.evaluate(() => Object.keys((window as any).__seen).length), { timeout: 10_000 })
      .toBe(COUNT);
    const seen = (await p.evaluate(() => (window as any).__seen)) as Record<string, number>;
    const lat = Array.from({ length: COUNT }, (_, i) => seen[String(i)]! - sentAt[i]!);
    all.push(...lat);
    rows.push(
      `${['alice', 'carol', 'dave'][idx]}: n=${lat.length} p50=${pct(lat, 50)}ms p95=${pct(lat, 95)}ms max=${Math.max(...lat)}ms`,
    );
  }
  const summary = [
    `MSG-01 전달 지연 (POST 시작 → 받는 쪽 DOM), 메시지 ${COUNT}건 × 받는 사람 ${receivers.length}명, 약 ${(1000 / GAP_MS).toFixed(1)}건/초`,
    ...rows,
    `전체: n=${all.length} p50=${pct(all, 50)}ms p95=${pct(all, 95)}ms max=${Math.max(...all)}ms`,
    `참고: POST 응답 시간 p50=${pct(postMs, 50)}ms p95=${pct(postMs, 95)}ms max=${Math.max(...postMs)}ms`,
  ].join('\n');
  console.log(summary);
  test.info().annotations.push({ type: 'MSG-01 latency', description: summary });
  expect(pct(all, 95)).toBeLessThanOrEqual(300);
});
