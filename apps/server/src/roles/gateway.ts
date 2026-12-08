import { createServer } from 'node:http';
import { Redis } from 'ioredis';
import { dependencyChecks, runHealthChecks } from '../modules/health/health.js';
import { Gateway } from '../realtime/gateway/gateway.js';
import type { RoleContext } from './context.js';

export async function createGatewayServer({ config, connections, version, logger }: RoleContext) {
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      const result = await runHealthChecks('gateway', version, dependencyChecks(connections));
      res.writeHead(result.status === 'ok' ? 200 : 503, { 'content-type': 'application/json' });
      res.end(JSON.stringify(result));
      return;
    }
    res.writeHead(404).end();
  });
  const subscriber = new Redis(config.WEAVE_REDIS_URL, { maxRetriesPerRequest: null });
  const gateway = new Gateway({
    db: connections.db,
    redis: connections.redis,
    subscriber,
    logger,
    allowedOrigins: [config.WEAVE_WEB_ORIGIN, ...config.WEAVE_EXTRA_WEB_ORIGINS],
    requireOrigin: config.NODE_ENV === 'production',
  });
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
