// FILE-01 성능 기록: 대용량 파일(기본 90MB) 1건을 화면에서 올려 업로드·완료·처리(Worker)까지 걸린 시간
// 실행: WEAVE_E2E_PERF=1 pnpm exec playwright test specs/perf/file-upload.spec.ts
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiOf, createChannel, expect, loginAs, test, uniqueName } from '../helpers';

test.skip(!process.env.WEAVE_E2E_PERF, 'WEAVE_E2E_PERF=1 일 때만 실행한다');
const MB = Number(process.env.WEAVE_E2E_PERF_UPLOAD_MB ?? 90);

test(`FILE-01 대용량 파일 ${MB}MB 1건 업로드·처리 시간 기록`, async ({ browser }) => {
  test.setTimeout(600_000);
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const c = await createChannel(api, wid, uniqueName('perf-upload'));
  await alice.goto(`/w/${wid}/c/${c.id}`);
  await expect(alice.getByRole('textbox', { name: '메시지 입력' })).toBeVisible({
    timeout: 15_000,
  });
  const path = join(tmpdir(), `weave-perf-${MB}mb.bin`);
  const buf = Buffer.alloc(MB * 1024 * 1024);
  for (let i = 0; i < buf.length; i += 4096) buf[i] = i % 251;
  writeFileSync(path, buf);
  const t0 = Date.now();
  const chooser = alice.waitForEvent('filechooser');
  await alice.getByRole('button', { name: '파일 첨부' }).click();
  await (await chooser).setFiles(path);
  const list = alice.getByRole('list', { name: '첨부 파일' });
  await expect(list.getByRole('progressbar')).toBeVisible();
  const tStart = Date.now();
  await expect(list.getByRole('progressbar')).toHaveCount(0, { timeout: 540_000 });
  const tUploaded = Date.now();
  await alice.getByRole('button', { name: '보내기' }).click();
  const link = alice
    .getByTestId('message-list')
    .getByRole('link', { name: `다운로드: weave-perf-${MB}mb.bin` });
  await expect(link).toBeVisible({ timeout: 30_000 });
  // Worker 처리(실제 형식·크기 확인)가 끝날 때까지: 파일 목록 API의 status
  let tReady = 0;
  await expect
    .poll(
      async () => {
        const r = (await api.call('GET', `/workspaces/${wid}/channels/${c.id}/files`)).body;
        const f = (r.files ?? r.items ?? [])[0];
        if (f?.status === 'ready' && !tReady) tReady = Date.now();
        return f?.status;
      },
      { timeout: 120_000, intervals: [500] },
    )
    .toBe('ready');
  const summary = `FILE-01 ${MB}MB: 첨부→업로드 완료 ${((tUploaded - t0) / 1000).toFixed(1)}초 (진행 막대 표시 ${tStart - t0}ms), 전송→처리 완료(ready) ${((tReady - tUploaded) / 1000).toFixed(1)}초, 합계 ${((tReady - t0) / 1000).toFixed(1)}초, 처리량 ${(MB / ((tUploaded - t0) / 1000)).toFixed(1)}MB/s`;
  console.log(summary);
  test.info().annotations.push({ type: 'FILE-01 upload', description: summary });
});
