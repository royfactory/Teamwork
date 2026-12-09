import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { emojiCharsPlugin } from './emoji-map.plugin';
// ADM-04 운영 빌드 미리보기(vite preview)에 웹 문서 보안 헤더를 붙인다. 정책은 @weave/shared webSecurityHeaders()
// dev 서버(5173)에는 붙이지 않는다: React Fast Refresh가 인라인 스크립트를 넣어 script-src 'self'에 막힌다
import { securityHeaders } from './scripts/security-headers.mjs';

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
    preview: {
      headers: securityHeaders({ ...process.env, ...env }, { https: false }),
    },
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
