// ADM-04 웹 문서 보안 헤더. 정책 자체는 @weave/shared의 webSecurityHeaders() 한 곳에 있고,
// 이 파일은 환경 변수 → 옵션 변환과 운영 호스팅용 설정 출력만 맡는다.
// - serve-proxied.mjs(개발 VM, 하위 경로 프록시)가 정적 파일 응답에 붙인다
// - vite preview(vite.config.ts)가 같은 함수를 쓴다. vite dev(5173)는 HMR 인라인 스크립트 때문에 CSP를 붙이지 않는다
// - 운영 정적 호스팅: `node scripts/security-headers.mjs --nginx` 가 nginx add_header 줄을 출력한다
//   (CloudFront 응답 헤더 정책이면 `--json`). 결과 예시는 apps/web/deploy/nginx-security-headers.conf.example
import { webSecurityHeaders } from '@weave/shared';

const originOf = (url) => {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
};
const list = (v) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * 환경 변수 → webSecurityHeaders 옵션.
 * - API: WEAVE_PUBLIC_API_URL (기본 http://localhost:4000) — 하위 경로 실행에서는 웹이 같은 origin으로 바꿔 부르지만
 *   서버가 준 절대 URL(아바타·아이콘 서명 URL)이 그대로 쓰일 때를 위해 허용한다
 * - 게이트웨이 WS: WEAVE_PUBLIC_GATEWAY_URL, 없으면 첫 번째 추가 웹 origin의 wss, 그것도 없으면 ws://localhost:{게이트웨이 포트}
 * - 스토리지: WEAVE_S3_PUBLIC_ENDPOINT / WEAVE_S3_ENDPOINT (Presigned URL 호스트)
 * - WEAVE_EXTRA_WEB_ORIGINS (CloudFront 등 앞단 origin, 쉼표 구분): 같은 화면이 그 origin으로 열리므로 연결·이미지에 허용
 */
export function headerOptionsFromEnv(env, { https, dev = false } = {}) {
  // 운영(https)에서 주소를 빠뜨리면 localhost 기본값이 정책에 들어간다 → 바로 실패시킨다 (개발 VM은 strict=false)
  if (https && env.WEAVE_HEADERS_STRICT !== '0') {
    const missing = [
      'WEAVE_PUBLIC_API_URL',
      'WEAVE_PUBLIC_GATEWAY_URL',
      'WEAVE_S3_PUBLIC_ENDPOINT',
    ].filter((k) => !env[k]);
    if (missing.length)
      throw new Error(`보안 헤더: 운영(https) 모드에는 ${missing.join(', ')} 가 필요합니다`);
  }
  const extra = list(env.WEAVE_EXTRA_WEB_ORIGINS).map(originOf).filter(Boolean);
  const api = originOf(
    env.WEAVE_PUBLIC_API_URL ?? `http://localhost:${env.WEAVE_API_PORT ?? 4000}`,
  );
  const gateway =
    originOf(env.WEAVE_PUBLIC_GATEWAY_URL ?? '') ??
    (extra[0]
      ? extra[0].replace(/^http/, 'ws')
      : `ws://localhost:${env.WEAVE_GATEWAY_PORT ?? 4001}`);
  const storage = originOf(
    env.WEAVE_S3_PUBLIC_ENDPOINT ?? env.WEAVE_S3_ENDPOINT ?? 'http://localhost:8333',
  );
  return {
    https: !!https,
    dev,
    apiOrigin: api,
    gatewayOrigin: gateway,
    storageOrigins: [...new Set([storage, ...extra].filter(Boolean))],
  };
}

/**
 * FILE-03 PDF 미리보기 iframe 허용 곳. @weave/shared 정책은 아직 frame-src 'none'이다(공유 정책 수정은 보류,
 * 보고 참고) → 여기서 그 지시어만 스토리지(또는 같은 origin의 중계 경로)로 바꾼다. 'self' 전체는 열지 않는다
 */
export function withFrameSources(headers, sources) {
  const list = [...new Set((sources ?? []).filter(Boolean))];
  if (!list.length) return headers;
  const csp = headers['content-security-policy'].replace(
    /(^|; )frame-src [^;]*/,
    `$1frame-src ${list.join(' ')}`,
  );
  return { ...headers, 'content-security-policy': csp };
}

/** frameSources를 안 주면 스토리지 origin(운영: 전용 도메인)을 iframe에 허용한다 */
export const securityHeaders = (env, o = {}) => {
  const opts = headerOptionsFromEnv(env, o);
  return withFrameSources(
    webSecurityHeaders(opts),
    o.frameSources ?? opts.storageOrigins.slice(0, 1),
  );
};

/** nginx `add_header` 줄 (always: 오류 응답에도 붙인다) */
export function nginxSnippet(headers) {
  return Object.entries(headers)
    .map(([k, v]) => `add_header ${k} "${v.replace(/"/g, '\\"')}" always;`)
    .join('\n');
}

// CLI: node scripts/security-headers.mjs [--nginx|--json] [--http]
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = new Set(process.argv.slice(2));
  let headers;
  try {
    headers = securityHeaders(process.env, { https: !args.has('--http') });
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  if (args.has('--json')) console.log(JSON.stringify(headers, null, 2));
  else
    console.log(
      [
        '# 세아위브 웹 문서 보안 헤더 (ADM-04). 생성: node apps/web/scripts/security-headers.mjs --nginx',
        '# 정책을 바꾸려면 packages/shared/src/security/headers.ts 를 고친 뒤 다시 생성한다',
        nginxSnippet(headers),
      ].join('\n'),
    );
}
