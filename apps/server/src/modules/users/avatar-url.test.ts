import { describe, expect, it } from 'vitest';
import { avatarUrlExpiry, avatarUrls, configureAvatarUrls, verifyAvatarSig } from './avatar-url.js';

configureAvatarUrls('http://api.test/api/v1', 'x'.repeat(40));
const U = {
  id: '0193a1b2-0000-7000-8000-000000000001',
  avatarKey: 'users/u/avatar/v1',
  avatarVersion: 1,
};
const parse = (url: string) => {
  const u = new URL(url);
  return { exp: Number(u.searchParams.get('exp')), sig: u.searchParams.get('sig')! };
};

describe('AUTH-06 아바타 URL 서명 (만료 포함)', () => {
  it('AUTH-06 같은 날에는 같은 URL(캐시 유지), 만료는 24~48시간 뒤이고 응답 expiresAt과 같다', () => {
    const day = Date.UTC(2026, 11, 9);
    const a = avatarUrls(U, day + 3_600_000)!;
    const b = avatarUrls(U, day + 20 * 3_600_000)!;
    expect(a.s72).toBe(b.s72);
    expect(new Date(a.expiresAt).getTime()).toBe(avatarUrlExpiry(day + 3_600_000) * 1000);
    const left = new Date(a.expiresAt).getTime() - (day + 20 * 3_600_000);
    expect(left).toBeGreaterThanOrEqual(24 * 3_600_000);
    expect(avatarUrls(U, day + 25 * 3_600_000)!.s72).not.toBe(a.s72); // 다음 날은 새 URL
  });

  it('AUTH-06 만료가 지났거나, 만료·버전·크기를 바꾸면 거절', () => {
    const now = Date.UTC(2026, 11, 9, 5);
    const { exp, sig } = parse(avatarUrls(U, now)!.s72);
    expect(verifyAvatarSig(U.id, 1, 72, exp, sig, now)).toBe(true);
    expect(verifyAvatarSig(U.id, 1, 72, exp, sig, exp * 1000 + 1)).toBe(false);
    expect(verifyAvatarSig(U.id, 1, 72, exp + 86_400 * 30, sig, now)).toBe(false);
    expect(verifyAvatarSig(U.id, 2, 72, exp, sig, now)).toBe(false);
    expect(verifyAvatarSig(U.id, 1, 192, exp, sig, now)).toBe(false);
  });
});
