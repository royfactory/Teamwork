import { verify } from '@node-rs/argon2';
import { describe, expect, it } from 'vitest';
import { hashPassword } from './password-login.service.js';

describe('ADM-04 비밀번호 해시', () => {
  it('ADM-04 비밀번호는 Argon2id로 해시한다', async () => {
    const h = await hashPassword('weave-dev-1234');
    expect(h.startsWith('$argon2id$')).toBe(true);
    expect(await verify(h, 'weave-dev-1234')).toBe(true);
    expect(await verify(h, 'wrong')).toBe(false);
  });
});
