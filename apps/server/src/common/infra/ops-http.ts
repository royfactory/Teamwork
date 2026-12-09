import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ServerRole } from '@weave/shared';
import type { HealthResponse } from '@weave/shared';
import { liveness } from '../../modules/health/health.js';
import { METRICS_CONTENT_TYPE, metricsAuthorized, registry } from '../metrics/metrics.js';

/**
 * Gateway·Worker의 운영용 HTTP 경로 (09 §3·§5). API는 같은 경로를 Nest 컨트롤러로 낸다.
 * - GET /health        liveness (의존성 안 봄, 항상 200)
 * - GET /health/ready  readiness (의존성 + 종료 중 아님, 아니면 503)
 * - GET /metrics       Prometheus. Bearer WEAVE_METRICS_TOKEN, 아니면 404
 * 처리했으면 true
 */
export async function handleOpsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  o: {
    role: ServerRole;
    version: string;
    /** readinessProbe (1초 캐시) */
    ready: () => Promise<HealthResponse>;
    metricsToken?: string;
  },
): Promise<boolean> {
  if (req.method !== 'GET') return false;
  const path = (req.url ?? '/').split('?')[0];
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (path === '/health') {
    json(200, liveness(o.role, o.version));
    return true;
  }
  if (path === '/health/ready') {
    const r = await o.ready();
    json(r.status === 'ok' ? 200 : 503, r);
    return true;
  }
  if (path === '/metrics') {
    if (!metricsAuthorized(req.headers.authorization, o.metricsToken)) {
      json(404, { error: { code: 'NOT_FOUND', message: 'Not Found' } });
      return true;
    }
    res.writeHead(200, { 'content-type': METRICS_CONTENT_TYPE, 'cache-control': 'no-store' });
    res.end(await registry.render());
    return true;
  }
  return false;
}
