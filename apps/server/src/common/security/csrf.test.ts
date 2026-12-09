import { describe, expect, it } from 'vitest';
import { checkSameOrigin } from './csrf.js';

const ALLOWED = ['https://weave.sae-a.com'];

describe('ADM-04 CSRF 출처 확인 (/auth/login, /auth/refresh)', () => {
  it('ADM-04 허용한 Origin은 통과한다', () => {
    expect(checkSameOrigin({ origin: 'https://weave.sae-a.com' }, ALLOWED, true)).toBe(true);
  });
  it('ADM-04 다른 Origin은 거절한다', () => {
    expect(checkSameOrigin({ origin: 'https://evil.example' }, ALLOWED, false)).toBe(false);
  });
  it('ADM-04 Origin이 없으면 Sec-Fetch-Site로 판단한다', () => {
    expect(checkSameOrigin({ 'sec-fetch-site': 'cross-site' }, ALLOWED, false)).toBe(false);
    expect(checkSameOrigin({ 'sec-fetch-site': 'same-origin' }, ALLOWED, true)).toBe(true);
  });
  it('ADM-04 둘 다 없으면 운영에서는 거절, 개발에서는 허용한다', () => {
    expect(checkSameOrigin({}, ALLOWED, true)).toBe(false);
    expect(checkSameOrigin({}, ALLOWED, false)).toBe(true);
  });
  it('ADM-04 루프백 origin은 개발에서만 받는다', () => {
    expect(checkSameOrigin({ origin: 'http://localhost:5180' }, ALLOWED, false)).toBe(true);
    expect(checkSameOrigin({ origin: 'http://localhost:5180' }, ALLOWED, true)).toBe(false);
  });
});
