import { DomainError } from '../errors/domain-error.js';

/**
 * ADM-04 CSRF: 쿠키(Refresh)를 쓰거나 만드는 경로(/auth/login, /auth/refresh)는 요청이 우리 웹에서 왔는지 본다.
 * - Origin이 있으면 허용 목록(웹 origin)에 있어야 한다
 * - Origin이 없으면 Sec-Fetch-Site가 cross-site가 아니어야 한다
 * - 둘 다 없으면 운영에서는 거절(브라우저는 POST에 항상 Origin을 붙인다), 개발·테스트에서는 도구 호출을 위해 허용
 * - 개발·테스트(production=false)에서는 루프백 origin(http://localhost:포트, 127.0.0.1)도 받는다 (serve-proxied 직접 접속 등)
 * Bearer 헤더만 쓰는 나머지 API는 브라우저가 자동으로 붙이는 자격 증명이 없어 CSRF 대상이 아니다
 */
export function checkSameOrigin(
  headers: Record<string, string | string[] | undefined>,
  allowedOrigins: readonly string[],
  production: boolean,
): boolean {
  const origin = typeof headers.origin === 'string' ? headers.origin : undefined;
  if (origin)
    return (
      allowedOrigins.includes(origin) ||
      (!production && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))
    );
  const site =
    typeof headers['sec-fetch-site'] === 'string' ? headers['sec-fetch-site'] : undefined;
  if (site) return site === 'same-origin' || site === 'same-site' || site === 'none';
  return !production;
}

export function assertSameOrigin(
  headers: Record<string, string | string[] | undefined>,
  allowedOrigins: readonly string[],
  production: boolean,
): void {
  if (!checkSameOrigin(headers, allowedOrigins, production))
    throw new DomainError('FORBIDDEN', '허용되지 않은 출처의 요청입니다');
}
