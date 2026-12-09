import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { ServerRole } from '@weave/shared';
import { configWarnings, loadConfig } from './config.js';
import { createConnections } from './common/infra/connections.js';
import { createLogger } from './common/infra/logger.js';
import { loggableError } from './common/errors/loggable.js';
import { lifecycle } from './common/infra/lifecycle.js';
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

for (const w of configWarnings(config)) logger.warn({ config: true }, w);

const ctx: RoleContext = { config, connections: createConnections(config), version, logger };

const starters: Record<ServerRole, () => Promise<Stop>> = {
  api: async () => (await import('./roles/api.js')).startApi(ctx),
  gateway: async () => (await import('./roles/gateway.js')).startGateway(ctx),
  worker: async () => (await import('./roles/worker.js')).startWorker(ctx),
};

const stop = await starters[role]();

// 09 §3 종료 순서 (SIGTERM, SIGINT):
// 1) draining: readiness가 503이 되고 WEAVE_SHUTDOWN_DRAIN_MS 동안 기다린다 (로드밸런서가 이 인스턴스를 뺀다)
// 2) 역할별 stop(): api는 처리 중인 요청을 끝내고 닫고, gateway는 1012로 끊고, worker는 지금 작업을 끝내고 잠금을 돌려준다
// 3) DB·Redis 연결을 닫고 종료. 전체가 WEAVE_SHUTDOWN_TIMEOUT_MS를 넘으면 강제 종료(1) — 잡던 트랜잭션은 연결이 끊기며 롤백된다
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    const started = Date.now();
    lifecycle.startDraining();
    logger.info({ signal, drainMs: config.WEAVE_SHUTDOWN_DRAIN_MS }, 'shutting down');
    const force = setTimeout(() => {
      logger.error({ timeoutMs: config.WEAVE_SHUTDOWN_TIMEOUT_MS }, 'shutdown timed out, exiting');
      process.exit(1);
    }, config.WEAVE_SHUTDOWN_TIMEOUT_MS);
    force.unref();
    try {
      if (config.WEAVE_SHUTDOWN_DRAIN_MS > 0)
        await new Promise((r) => setTimeout(r, config.WEAVE_SHUTDOWN_DRAIN_MS));
      await stop();
      await ctx.connections.close();
      logger.info({ ms: Date.now() - started }, 'shutdown complete');
      process.exit(0);
    } catch (err) {
      logger.error({ err: loggableError(err) }, 'shutdown failed');
      process.exit(1);
    }
  });
}
