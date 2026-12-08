// MSG-09 성능: 메시지가 1만 개 이상인 실제 대화방에서 가상 스크롤이 버벅이지 않는다 (60fps 목표)
// 준비: pnpm db:seed:load (대화방마다 수만 건). 실행: WEAVE_E2E_PERF=1 pnpm exec playwright test specs/perf/msg09-scroll.spec.ts
// 방법: 가장 메시지가 많은 공개 채널을 열고, 위로 스크롤해 과거 메시지를 1만 건 이상 불러온 뒤
//       (1) 프레임마다 scrollTop을 옮기는 연속 스크롤, (2) 마우스 휠 스크롤 동안 requestAnimationFrame 간격을 잰다.
import type { Page } from '@playwright/test';
import { apiOf, expect, loginAs, sql, test } from '../helpers';

test.skip(!process.env.WEAVE_E2E_PERF, 'WEAVE_E2E_PERF=1 일 때만 실행한다');

const TARGET_LOADED = Number(process.env.WEAVE_E2E_PERF_LOADED ?? 10_000);
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
};
const list = (page: Page) => page.getByTestId('message-list');
const seqs = (page: Page) =>
  list(page)
    .locator('[data-seq]')
    .evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-seq'))));

/** 프레임 간격 측정: run 동안 rAF 간격(ms)을 모은다 */
async function measure(page: Page, mode: 'step' | 'idle', ms: number, step = 0) {
  return page.evaluate(
    ({ mode, ms, step }) =>
      new Promise<number[]>((resolve) => {
        const el = document.querySelector('[data-testid="message-list"]') as HTMLElement;
        const gaps: number[] = [];
        let last = performance.now();
        const end = last + ms;
        const tick = (t: number) => {
          gaps.push(t - last);
          last = t;
          if (mode === 'step') el.scrollTop += step;
          if (t < end) requestAnimationFrame(tick);
          else resolve(gaps.slice(1));
        };
        requestAnimationFrame(tick);
      }),
    { mode, ms, step },
  );
}

test('MSG-09 메시지가 1만 개 이상이어도 가상 스크롤로 60fps에 가깝게 스크롤한다', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  // alice가 멤버인 공개 채널 중 메시지가 가장 많은 곳
  const [cid, name, total] = sql(`
    SELECT c.id, c.name, count(m.id) FROM channels c
    JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = '${api.userId}' AND cm.left_at IS NULL
    JOIN messages m ON m.channel_id = c.id AND m.thread_root_id IS NULL AND m.deleted_at IS NULL
    WHERE c.workspace_id = '${wid}' AND c.type = 'public' AND c.archived_at IS NULL
    GROUP BY c.id, c.name ORDER BY count(m.id) DESC LIMIT 1`).split('\t');
  expect(Number(total), '1만 건 이상 대화방이 필요하다 (pnpm db:seed:load)').toBeGreaterThanOrEqual(
    TARGET_LOADED,
  );
  await alice.goto(`/w/${wid}/c/${cid}`);
  await expect(alice.getByRole('heading', { level: 2, name: name! })).toBeVisible();
  await expect(list(alice).locator('[data-seq]').first()).toBeVisible();
  const latest = Math.max(...(await seqs(alice)));

  // 과거 메시지를 1만 건 이상 불러온다 (위로 스크롤 → before= 50건씩)
  const t0 = Date.now();
  let pages = 0;
  let oldest = Math.min(...(await seqs(alice)));
  while (latest - oldest + 1 < TARGET_LOADED) {
    const prev = oldest;
    const res = alice.waitForResponse((r) => r.url().includes('before='), { timeout: 15_000 });
    await list(alice).evaluate((el) => (el.scrollTop = 0));
    await res;
    pages++;
    await expect.poll(async () => Math.min(...(await seqs(alice)))).toBeLessThan(prev);
    oldest = Math.min(...(await seqs(alice)));
  }
  const loadSec = (Date.now() - t0) / 1000;
  const loaded = latest - oldest + 1;
  const domRows = await list(alice).locator('[data-seq]').count();

  // 기준: 스크롤하지 않을 때의 프레임 간격 (이 환경의 rAF 자체 성능)
  const idle = await measure(alice, 'idle', 2_000);
  // 맨 위에서 아래로 연속 스크롤 (프레임마다 40px ≈ 2,400px/초)
  const step = await measure(alice, 'step', 5_000, 40);
  // 마우스 휠 스크롤: 휠을 굴리는 동안 프레임 간격
  const box = (await list(alice).boundingBox())!;
  await alice.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const wheelGaps = measure(alice, 'idle', 4_000);
  for (let i = 0; i < 80; i++) await alice.mouse.wheel(0, i % 20 < 10 ? -300 : 300);
  const wheel = await wheelGaps;
  const domRowsAfter = await list(alice).locator('[data-seq]').count();

  const fps = (gaps: number[]) => 1000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length);
  const longFrames = (gaps: number[]) => gaps.filter((g) => g > 1000 / 60 + 4).length;
  const summary = [
    `MSG-09 가상 스크롤: #${name} (대화방 메시지 ${total}건), 불러온 메시지 ${loaded}건 (${pages}페이지, ${loadSec.toFixed(1)}초)`,
    `DOM에 그린 메시지 행: 불러온 직후 ${domRows}개, 스크롤 뒤 ${domRowsAfter}개`,
    `기준(스크롤 없음, 2초): 평균 ${fps(idle).toFixed(1)}fps, p95=${pct(idle, 95).toFixed(1)}ms`,
    `연속 스크롤(40px/프레임, 5초): 평균 ${fps(step).toFixed(1)}fps, 프레임 간격 p50=${pct(step, 50).toFixed(1)}ms p95=${pct(step, 95).toFixed(1)}ms max=${Math.max(...step).toFixed(1)}ms, 20.7ms 초과 ${longFrames(step)}/${step.length}`,
    `휠 스크롤(4초): 평균 ${fps(wheel).toFixed(1)}fps, p50=${pct(wheel, 50).toFixed(1)}ms p95=${pct(wheel, 95).toFixed(1)}ms max=${Math.max(...wheel).toFixed(1)}ms, 20.7ms 초과 ${longFrames(wheel)}/${wheel.length}`,
  ].join('\n');
  console.log(summary);
  test.info().annotations.push({ type: 'MSG-09 scroll', description: summary });
  expect(loaded).toBeGreaterThanOrEqual(TARGET_LOADED);
  expect(domRowsAfter).toBeLessThan(200); // 1만 건을 다 그리지 않는다
  expect(fps(step)).toBeGreaterThanOrEqual(55);
  expect(pct(step, 95)).toBeLessThanOrEqual(1000 / 60 + 4);
});
