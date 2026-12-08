import { defineConfig, devices } from '@playwright/test';

// E2E: 로컬 개발 서버(pnpm infra:up && pnpm db:seed --reset && pnpm dev)가 떠 있는 상태에서 실행한다
export default defineConfig({
  testDir: './specs',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.WEAVE_E2E_BASE_URL ?? 'http://localhost:5173',
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
