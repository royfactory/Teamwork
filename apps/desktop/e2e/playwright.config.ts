import { defineConfig } from '@playwright/test';

// Electron 셸 E2E (DESK-01·02·05·06). 웹 개발 서버 없이 테스트가 띄우는 가짜 웹 앱(fixture-server.ts)을 로드한다.
// 먼저 `pnpm --filter @weave/desktop build`. 디스플레이가 없는 Linux는 `xvfb-run -a pnpm --filter @weave/desktop test:electron`
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  timeout: 30_000,
  workers: 1,
  reporter: [['list']],
});
