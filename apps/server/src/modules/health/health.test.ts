import { afterEach, describe, expect, it } from 'vitest';
import { lifecycle } from '../../common/infra/lifecycle.js';
import { liveness, readinessChecks, runHealthChecks } from './health.js';

const up = {
  pool: { query: async () => ({}) },
  redis: { ping: async () => 'PONG' },
} as never;

describe('헬스체크 집계', () => {
  afterEach(() => lifecycle.reset());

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

  it('OPS liveness는 의존성을 보지 않는다', () => {
    expect(liveness('gateway', '1.0.0')).toEqual({
      status: 'ok',
      role: 'gateway',
      version: '1.0.0',
      checks: {},
    });
  });

  it('OPS readiness는 스토리지를 확인하고, 종료 중(draining)이면 degraded', async () => {
    const storage = { head: async () => null };
    const ok = await runHealthChecks('api', '0', readinessChecks(up, storage));
    expect(ok.checks).toEqual({ postgres: 'up', redis: 'up', storage: 'up', accepting: 'up' });
    const badStorage = {
      head: async () => {
        throw new Error('AccessDenied');
      },
    };
    expect(
      (await runHealthChecks('api', '0', readinessChecks(up, badStorage))).checks.storage,
    ).toBe('down');
    lifecycle.startDraining();
    const draining = await runHealthChecks('api', '0', readinessChecks(up, storage));
    expect(draining.status).toBe('degraded');
    expect(draining.checks.accepting).toBe('down');
  });
});

describe('OPS readiness 캐시', () => {
  afterEach(() => lifecycle.reset());

  it('OPS 의존성 결과는 1초 안에는 다시 확인하지 않고, 종료 중 여부는 매번 본다', async () => {
    const { readinessProbe } = await import('./health.js');
    let pings = 0;
    const conn = {
      pool: { query: async () => ({}) },
      redis: { ping: async () => void pings++ },
    } as never;
    const probe = readinessProbe('api', '0', conn, undefined, 1_000);
    const [a, b] = await Promise.all([probe(), probe()]);
    await probe();
    expect(pings).toBe(1);
    expect(a.status).toBe('ok');
    expect(b.checks.accepting).toBe('up');
    lifecycle.startDraining();
    const c = await probe();
    expect(pings).toBe(1);
    expect(c).toMatchObject({ status: 'degraded', checks: { accepting: 'down', redis: 'up' } });
    const short = readinessProbe('api', '0', conn, undefined, 0);
    await short();
    await short();
    expect(pings).toBe(3);
  });
});
