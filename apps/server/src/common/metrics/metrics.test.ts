import { describe, expect, it } from 'vitest';
import { Counter, Gauge, Histogram, Registry, metricsAuthorized } from './metrics.js';

describe('OPS-METRICS Prometheus 텍스트', () => {
  it('OPS-METRICS 카운터·게이지·히스토그램을 텍스트 형식으로 낸다', async () => {
    const r = new Registry();
    const c = r.register(new Counter('t_total', 'help'));
    c.inc({ route: '/a/:id', status: 200 });
    c.inc({ status: 200, route: '/a/:id' });
    r.register(new Gauge('t_gauge', 'g', () => [[{ kind: 'x' }, 3]]));
    const hist = r.register(new Histogram('t_seconds', 'h', [0.1, 1]));
    hist.observe({}, 0.05);
    hist.observe({}, 0.5);
    const text = await r.render();
    expect(text).toContain('# TYPE t_total counter\nt_total{route="/a/:id",status="200"} 2');
    expect(text).toContain('t_gauge{kind="x"} 3');
    expect(text).toContain('t_seconds_bucket{le="0.1"} 1');
    expect(text).toContain('t_seconds_bucket{le="1"} 2');
    expect(text).toContain('t_seconds_bucket{le="+Inf"} 2');
    expect(text).toContain('t_seconds_count 2');
  });

  it('OPS-METRICS 라벨 값의 따옴표·줄바꿈을 이스케이프한다', async () => {
    const r = new Registry();
    r.register(new Counter('e_total', 'h')).inc({ v: 'a"b\nc' });
    expect(await r.render()).toContain('e_total{v="a\\"b\\nc"} 1');
  });

  it('OPS-METRICS 수집 실패한 게이지는 빠지고 나머지는 나온다', async () => {
    const r = new Registry();
    r.register(
      new Gauge('bad', 'h', () => {
        throw new Error('db down');
      }),
    );
    r.register(new Counter('good_total', 'h')).inc();
    const text = await r.render();
    expect(text).not.toContain('bad');
    expect(text).toContain('good_total 1');
  });

  it('OPS-METRICS 토큰: 설정하지 않으면 늘 거절, Bearer로 같은 값만 통과', () => {
    expect(metricsAuthorized('Bearer x', undefined)).toBe(false);
    expect(metricsAuthorized(undefined, 't'.repeat(32))).toBe(false);
    expect(metricsAuthorized('t'.repeat(32), 't'.repeat(32))).toBe(false);
    expect(metricsAuthorized(`Bearer ${'t'.repeat(31)}`, 't'.repeat(32))).toBe(false);
    expect(metricsAuthorized(`Bearer ${'t'.repeat(32)}`, 't'.repeat(32))).toBe(true);
  });
});
