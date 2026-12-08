import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { ServerRole } from '@weave/shared';
import { loadConfig } from './config.js';
import { createConnections } from './common/infra/connections.js';
import { createLogger } from './common/infra/logger.js';
import { loggableError } from './common/errors/loggable.js';
import type { RoleContext, Stop } from './roles/context.js';

// 하나의 코드베이스, 역할 3개 (04 §3.1, ADR-06): node dist/main.js --role=api|gateway|worker
const { values } = parseArgs({ options: { role: { type: 'string', default: 'api' } } });
const role = ServerRole.parse(values.role);
const config = loadConfig();
const logger = createLogger(role, config.WEAVE_LOG_LEVEL);
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };

// 처리되지 않은 Promise 거부는 로그만 남긴다. 연결·요청 단위로 격리되어 있으므로 프로세스를 내리지 않는다
// (게이트웨이가 내려가면 모든 WebSocket이 한꺼번에 재접속한다)
process.on('unhandledRejection', (reason) => {
  logger.error({ err: loggableError(reason) }, 'unhandled promise rejection');
});

const ctx: RoleContext = { config, connections: createConnections(config), version, logger };

const starters: Record<ServerRole, () => Promise<Stop>> = {
  api: async () => (await import('./roles/api.js')).startApi(ctx),
  gateway: async () => (await import('./roles/gateway.js')).startGateway(ctx),
  worker: async () => (await import('./roles/worker.js')).startWorker(ctx),
};

const stop = await starters[role]();

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    await stop();
    await ctx.connections.close();
    process.exit(0);
  });
}
