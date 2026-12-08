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
