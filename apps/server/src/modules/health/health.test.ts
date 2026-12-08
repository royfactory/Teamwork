import { describe, expect, it } from 'vitest';
import { runHealthChecks } from './health.js';

describe('헬스체크 집계', () => {
  it('모든 의존성이 정상이면 ok', async () => {
    const r = await runHealthChecks('api', '0.0.0', {
      postgres: async () => {},
      redis: async () => {},
    });
    expect(r).toEqual({
      status: 'ok',
      role: 'api',
      version: '0.0.0',
      checks: { postgres: 'up', redis: 'up' },
    });
  });

  it('하나라도 실패하면 degraded이고 실패한 항목을 알려준다', async () => {
    const r = await runHealthChecks('worker', '0.0.0', {
      postgres: async () => {},
      redis: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    expect(r.status).toBe('degraded');
    expect(r.checks).toEqual({ postgres: 'up', redis: 'down' });
  });
});
