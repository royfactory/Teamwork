import { defineConfig } from 'vitest/config';

// 단위 테스트만 (main 프로세스 순수 로직). Electron E2E는 e2e/ (Playwright, test:electron)
export default defineConfig({ test: { include: ['src/**/*.test.ts'] } });
