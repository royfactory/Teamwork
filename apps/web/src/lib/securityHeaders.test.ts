import { webSecurityHeaders } from '@weave/shared';
import { describe, expect, it } from 'vitest';
import {
  headerOptionsFromEnv,
  nginxSnippet,
  securityHeaders,
  withFrameSources,
} from '../../scripts/security-headers.mjs';

// ADM-04 serve-proxied·vite preview·운영 예시가 같은 정책 함수(webSecurityHeaders)를 쓰는지
describe('ADM-04 웹 문서 보안 헤더 (환경 → 정책)', () => {
  const env = {
    WEAVE_EXTRA_WEB_ORIGINS: 'https://d1pudha88n2har.cloudfront.net',
    WEAVE_S3_ENDPOINT: 'http://localhost:8333',
    // 개발 VM(serve-proxied)처럼 운영 주소 없이 https 헤더를 만든다
    WEAVE_HEADERS_STRICT: '0',
  };

  it('ADM-04 CloudFront origin(+wss)·API·스토리지를 연결에 허용하고, 서비스 워커는 self', () => {
    const csp = securityHeaders(env, { https: true })['content-security-policy']!;
    const connect = csp.split('; ').find((d) => d.startsWith('connect-src'))!;
    expect(connect).toContain("'self'");
    expect(connect).toContain('wss://d1pudha88n2har.cloudfront.net');
    expect(connect).toContain('https://d1pudha88n2har.cloudfront.net');
    expect(connect).toContain('http://localhost:4000');
    expect(connect).toContain('http://localhost:8333');
    expect(csp).toContain("worker-src 'self'");
    expect(csp).not.toMatch(/script-src[^;]*unsafe/);
  });

  it('ADM-04 HTTPS로 들어올 때만 HSTS·upgrade-insecure-requests (http 직접 접속은 깨지지 않게)', () => {
    const https = securityHeaders(env, { https: true });
    const http = securityHeaders(env, { https: false });
    expect(https['strict-transport-security']).toBeDefined();
    expect(http['strict-transport-security']).toBeUndefined();
    expect(http['content-security-policy']).not.toContain('upgrade-insecure-requests');
    expect(http['x-content-type-options']).toBe('nosniff');
  });

  it('ADM-04 결과는 @weave/shared webSecurityHeaders()와 같고, nginx 예시는 그 값을 그대로 쓴다', () => {
    const o = headerOptionsFromEnv(env, { https: true });
    expect(securityHeaders(env, { https: true })).toEqual(
      withFrameSources(webSecurityHeaders(o), ['http://localhost:8333']),
    );
    const snippet = nginxSnippet(webSecurityHeaders(o));
    expect(snippet).toContain('add_header x-content-type-options "nosniff" always;');
    expect(snippet.split('\n')).toHaveLength(Object.keys(webSecurityHeaders(o)).length);
  });

  it('FILE-03 PDF 미리보기 iframe은 스토리지(또는 중계 경로)만 연다. self는 열지 않는다', () => {
    const prod = securityHeaders(env, { https: true })['content-security-policy']!;
    expect(prod).toContain('frame-src http://localhost:8333;');
    const relayed = securityHeaders(env, {
      https: true,
      frameSources: ['https://d1pudha88n2har.cloudfront.net/code/ports/5180/s3/'],
    })['content-security-policy']!;
    expect(relayed).toContain(
      'frame-src https://d1pudha88n2har.cloudfront.net/code/ports/5180/s3/;',
    );
    expect(relayed).not.toMatch(/frame-src[^;]*'self'/);
    expect(relayed).toContain("frame-ancestors 'none'");
  });

  it('ADM-04 운영(https)에서 API·게이트웨이·스토리지 주소가 없으면 실패한다', () => {
    expect(() => securityHeaders({}, { https: true })).toThrow(/WEAVE_PUBLIC_API_URL/);
    expect(() =>
      securityHeaders(
        {
          WEAVE_PUBLIC_API_URL: 'https://weave.sae-a.com',
          WEAVE_PUBLIC_GATEWAY_URL: 'wss://weave.sae-a.com',
          WEAVE_S3_PUBLIC_ENDPOINT: 'https://files.weave.sae-a.com',
        },
        { https: true },
      ),
    ).not.toThrow();
    expect(() => securityHeaders({}, { https: false })).not.toThrow();
  });
});
