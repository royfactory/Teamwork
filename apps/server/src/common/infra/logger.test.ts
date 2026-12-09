import { describe, expect, it } from 'vitest';
import { redactUrl } from './logger.js';

describe('로그 위생: 요청 URL', () => {
  it('WS-03 초대 확인·수락 경로의 토큰을 지운다', () => {
    expect(redactUrl('/api/v1/invites/abcDEF_123-xyz')).toBe('/api/v1/invites/[redacted]');
    expect(redactUrl('/api/v1/invites/abcDEF_123-xyz/accept')).toBe(
      '/api/v1/invites/[redacted]/accept',
    );
  });

  it('WS-03 워크스페이스 초대 관리 경로(토큰 없음)는 그대로 둔다', () => {
    expect(redactUrl('/api/v1/workspaces/w1/invites')).toBe('/api/v1/workspaces/w1/invites');
    expect(redactUrl('/api/v1/workspaces/w1/invite-links/l1')).toBe(
      '/api/v1/workspaces/w1/invite-links/l1',
    );
  });

  it('RT-01 쿼리의 ticket·token 값을 지운다', () => {
    expect(redactUrl('/ws?ticket=secret&x=1')).toBe('/ws?ticket=[redacted]&x=1');
    expect(redactUrl('/a?Token=abc')).toBe('/a?Token=[redacted]');
  });
});

describe('OPS-LOG 로그 위생: 키·값 가림', () => {
  it('OPS-LOG 비밀 키는 깊이와 대소문자에 상관없이 가린다', async () => {
    const { scrubLogObject, REDACTED } = await import('./logger.js');
    expect(
      scrubLogObject({
        password: 'p',
        a: { Access_Token: 't', b: [{ refreshToken: 'r', contentText: '본문', ok: 1 }] },
        req: { url: '/x' },
      }),
    ).toEqual({
      password: REDACTED,
      a: { Access_Token: REDACTED, b: [{ refreshToken: REDACTED, contentText: REDACTED, ok: 1 }] },
      req: { url: '/x' },
    });
  });

  it('OPS-LOG 문자열 속 서명 URL 쿼리·Bearer·ticket·초대 토큰을 지운다', async () => {
    const { scrubString } = await import('./logger.js');
    expect(
      scrubString('GET https://s3.example/b/k.png?X-Amz-Algorithm=AWS4&X-Amz-Signature=abc failed'),
    ).toBe('GET https://s3.example/b/k.png?[redacted] failed');
    expect(scrubString('auth Bearer eyJhbGciOi.x.y')).toBe('auth Bearer [redacted]');
    expect(scrubString('/ws?ticket=abc&x=1')).toBe('/ws?ticket=[redacted]&x=1');
    expect(scrubString('/api/v1/invites/tok123/accept')).toBe('/api/v1/invites/[redacted]/accept');
    // 서명 없는 평범한 URL은 그대로
    expect(scrubString('https://weave.sae-a.com/a?page=2')).toBe(
      'https://weave.sae-a.com/a?page=2',
    );
  });

  it('OPS-LOG Error는 직렬화한 뒤 메시지·스택의 비밀을 지운다', async () => {
    const { scrubLogObject } = await import('./logger.js');
    const out = scrubLogObject({ err: new Error('x https://s/k?X-Amz-Signature=zz') }) as {
      err: { message: string; stack: string };
    };
    expect(out.err.message).toBe('x https://s/k?[redacted]');
    expect(out.err.stack).not.toContain('zz');
  });
});
