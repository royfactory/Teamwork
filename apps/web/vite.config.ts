import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { emojiCharsPlugin } from './emoji-map.plugin';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '../../', 'WEAVE_');
  const apiPort = env.WEAVE_API_PORT ?? '4000';
  const gatewayPort = env.WEAVE_GATEWAY_PORT ?? '4001';
  return {
    envDir: '../../',
    envPrefix: 'WEAVE_PUBLIC_',
    // 하위 경로 서빙(예: 워크숍 프록시)용. 기본은 루트. lib/basePath.ts 참고
    base: process.env.WEAVE_PUBLIC_BASE_PATH ?? '/',
    plugins: [react(), tailwindcss(), emojiCharsPlugin()],
    server: {
      port: 5173,
      strictPort: true,
      // 같은 origin으로 API와 WebSocket을 프록시한다 (Refresh 쿠키, Origin 검사)
      proxy: {
        '/api': `http://localhost:${apiPort}`,
        '/ws': { target: `ws://localhost:${gatewayPort}`, ws: true },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test-setup.ts'],
    },
  };
});
