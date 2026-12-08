import { defineConfig } from 'vitest/config';

// 단위 테스트: pnpm test / 통합 테스트(Docker 필요): pnpm test:integration
export default defineConfig({
  test: {
    include:
      process.env.WEAVE_TEST_KIND === 'integration'
        ? ['src/**/*.integration.test.ts']
        : ['src/**/*.test.ts'],
    exclude:
      process.env.WEAVE_TEST_KIND === 'integration'
        ? []
        : ['src/**/*.integration.test.ts', 'node_modules/**'],
    hookTimeout: 180_000,
    testTimeout: 60_000,
    fileParallelism: false,
  },
});
