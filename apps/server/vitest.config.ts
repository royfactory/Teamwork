import { defineConfig } from 'vitest/config';

// 단위 테스트: pnpm test (src/**) / 통합 테스트(Docker 필요): pnpm test:integration (test/**)
const integration = process.env.WEAVE_TEST_KIND === 'integration';
export default defineConfig({
  test: integration
    ? {
        include: ['test/**/*.test.ts'],
        hookTimeout: 240_000,
        testTimeout: 30_000,
        fileParallelism: false,
      }
    : { include: ['src/**/*.test.ts'] },
});
