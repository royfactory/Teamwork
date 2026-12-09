import { describe, expect, it } from 'vitest';
import { HSTS_VALUE, webSecurityHeaders } from './headers.js';

describe('ADM-04 웹 문서 보안 헤더 정책', () => {
  const prod = webSecurityHeaders({
    https: true,
    apiOrigin: 'https://api.weave.example',
    gatewayOrigin: 'wss://rt.weave.example',
    storageOrigins: ['https://files.weave.example'],
  });

  it('ADM-04 CSP는 인라인 스크립트를 막고 API·게이트웨이·스토리지만 연결을 허용한다', () => {
    const csp = prod['content-security-policy']!;
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toMatch(
      /connect-src 'self' https:\/\/api\.weave\.example wss:\/\/rt\.weave\.example wss:\/\/api\.weave\.example https:\/\/files\.weave\.example/,
    );
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('ADM-04 HTTPS면 HSTS, 항상 X-Content-Type-Options: nosniff', () => {
    expect(prod['strict-transport-security']).toBe(HSTS_VALUE);
    expect(prod['x-content-type-options']).toBe('nosniff');
    const dev = webSecurityHeaders({ https: false, dev: true });
    expect(dev['strict-transport-security']).toBeUndefined();
    expect(dev['x-content-type-options']).toBe('nosniff');
    expect(dev['content-security-policy']).not.toContain('upgrade-insecure-requests');
  });
});
