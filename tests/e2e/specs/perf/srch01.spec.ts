// SRCH-01 성능: 메시지 100만 건(pnpm db:seed:load)에서 검색 응답 p95 ≤ 1초.
// 05 §4.5 기준선(로컬 Docker): 흔한 검색어 관련도순 260ms · 최신순 135ms, 드문 검색어 179ms, 결과 없음 14ms
// 실행: WEAVE_E2E_PERF=1 pnpm exec playwright test specs/perf/srch01.spec.ts
// 측정: Node에서 GET /search/messages 왕복 시간 (HTTP 포함). 검색어마다 3번 데운 뒤 30번
import {
  apiOf,
  clearRateLimits,
  createChannel,
  expect,
  loginAs,
  sql,
  test,
  uniqueName,
} from '../helpers';

test.skip(!process.env.WEAVE_E2E_PERF, 'WEAVE_E2E_PERF=1 일 때만 실행한다');
const N = Number(process.env.WEAVE_E2E_PERF_SEARCH_N ?? 30);
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
};

test('SRCH-01 메시지 100만 건에서 검색 p95 1초 안에 응답한다', async ({ browser }) => {
  test.setTimeout(600_000);
  const total = Number(sql('SELECT count(*) FROM messages'));
  // WEAVE_E2E_PERF_MIN_MESSAGES로 낮추면 작은 시드에서도 잴 수 있다(참고용 — 100만 건 기준을 대신하지 않는다)
  const min = Number(process.env.WEAVE_E2E_PERF_MIN_MESSAGES ?? 1_000_000);
  expect(total, '메시지 100만 건이 필요하다 (pnpm db:seed:load)').toBeGreaterThanOrEqual(min);
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const c = await createChannel(api, wid, uniqueName('perf-srch'));
  const rare = `희귀어${Date.now().toString(36)}`;
  for (let i = 0; i < 5; i++) await api.send(wid, c.id, `${rare} 드문 메시지 ${i}`);
  const share = (q: string) =>
    Number(
      sql(
        `SELECT round(100.0 * count(*) FILTER (WHERE content_text LIKE '%${q}%') / count(*), 1) FROM messages WHERE workspace_id = '${wid}'`,
      ),
    );
  const cases: Array<{ label: string; q: string; sort?: string }> = [
    { label: `흔한 검색어 "회의록" (${share('회의록')}% 일치) 관련도순`, q: '회의록' },
    { label: `흔한 검색어 "회의록" 최신순`, q: '회의록', sort: 'recent' },
    { label: `흔한 검색어 "배포" (${share('배포')}% 일치) 관련도순`, q: '배포' },
    { label: '두 단어 "배포 일정" 관련도순', q: '배포 일정' },
    { label: '수식어 "회의록 in:#general"', q: '회의록 in:#general' },
    { label: '드문 검색어 (5건)', q: rare },
    { label: '결과 없음', q: 'zzqq없는검색어' },
  ];
  const rows: string[] = [];
  const all: number[] = [];
  for (const cse of cases) {
    const path = `/workspaces/${wid}/search/messages?q=${encodeURIComponent(cse.q)}${cse.sort ? `&sort=${cse.sort}` : ''}`;
    // 검색 사용자별 한도는 따로 검증한다. 측정 구간 밖에서 비운다
    clearRateLimits();
    for (let i = 0; i < 3; i++) await api.call('GET', path);
    const times: number[] = [];
    let hits = 0;
    for (let i = 0; i < N; i++) {
      if (i % 5 === 4) clearRateLimits();
      const t0 = performance.now();
      const r = await api.call('GET', path);
      times.push(performance.now() - t0);
      expect(r.status).toBe(200);
      hits = r.body.hits.length;
    }
    all.push(...times);
    rows.push(
      `${cse.label}: 결과 ${hits}건, p50 ${pct(times, 50).toFixed(0)}ms, p95 ${pct(times, 95).toFixed(0)}ms, 최대 ${Math.max(...times).toFixed(0)}ms`,
    );
  }
  // 화면에서 한 번: Enter → 첫 결과 카드
  await alice.getByRole('combobox', { name: '검색' }).click();
  await alice.getByRole('combobox', { name: '검색' }).fill('회의록');
  const t0 = Date.now();
  await alice.keyboard.press('Enter');
  await expect(
    alice.locator('section[aria-labelledby="search-title"]').getByRole('link').first(),
  ).toBeVisible({ timeout: 10_000 });
  const ui = Date.now() - t0;
  const summary = [
    `SRCH-01 검색 응답 (메시지 ${total.toLocaleString()}건, 검색어마다 ${N}회, 데운 뒤)`,
    ...rows,
    `전체: n=${all.length} p50 ${pct(all, 50).toFixed(0)}ms p95 ${pct(all, 95).toFixed(0)}ms 최대 ${Math.max(...all).toFixed(0)}ms`,
    `화면: Enter → 첫 결과 카드 ${ui}ms`,
  ].join('\n');
  console.log(summary);
  test.info().annotations.push({ type: 'SRCH-01', description: summary });
  expect(pct(all, 95)).toBeLessThanOrEqual(1000);
});
