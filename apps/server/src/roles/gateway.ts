import { createServer } from 'node:http';
import { Redis } from 'ioredis';
import { handleOpsRequest } from '../common/infra/ops-http.js';
import { Gauge, registry } from '../common/metrics/metrics.js';
import { readinessProbe } from '../modules/health/health.js';
import { Gateway } from '../realtime/gateway/gateway.js';
import type { RoleContext } from './context.js';

export async function createGatewayServer(
  { config, connections, version, logger }: RoleContext,
  opts: { closeGraceMs?: number } = {},
) {
  // 09 §3·§5: /health(liveness), /health/ready(postgres·redis·종료 중 아님), /metrics(토큰)
  const ready = readinessProbe('gateway', version, connections);
  const server = createServer(async (req, res) => {
    const handled = await handleOpsRequest(req, res, {
      role: 'gateway',
      version,
      ready,
      metricsToken: config.WEAVE_METRICS_TOKEN,
    }).catch(() => false);
    if (!handled && !res.headersSent) res.writeHead(404).end();
  });
  const subscriber = new Redis(config.WEAVE_REDIS_URL, { maxRetriesPerRequest: null });
  const gateway = new Gateway({
    db: connections.db,
    redis: connections.redis,
    subscriber,
    logger,
    allowedOrigins: [config.WEAVE_WEB_ORIGIN, ...config.WEAVE_EXTRA_WEB_ORIGINS],
    requireOrigin: config.NODE_ENV === 'production',
    ...(opts.closeGraceMs !== undefined ? { closeGraceMs: opts.closeGraceMs } : {}),
  });
  registry.replace(
    new Gauge('weave_ws_connections', '지금 열린 WebSocket 연결 수 (이 게이트웨이)', () => [
      [{}, gateway.connectionCount],
    ]),
  );
  await gateway.attach(server);
  const close = async () => {
    await gateway.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    subscriber.disconnect();
  };
  return { server, gateway, close };
}

export async function startGateway(ctx: RoleContext) {
  const { server, close } = await createGatewayServer(ctx);
  await new Promise<void>((resolve) =>
    server.listen(ctx.config.WEAVE_GATEWAY_PORT, '0.0.0.0', resolve),
  );
  ctx.logger.info({ port: ctx.config.WEAVE_GATEWAY_PORT }, 'gateway listening');
  return close;
}
