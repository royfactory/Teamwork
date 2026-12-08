import type { HealthResponse, ServerRole } from '@weave/shared';
import type { Connections } from '../../common/infra/connections.js';

export type Check = () => Promise<void>;

const TIMEOUT_MS = 2_000;

function withTimeout(check: Check): Promise<void> {
  return Promise.race([
    check(),
    new Promise<void>((_, reject) => setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS)),
  ]);
}

export async function runHealthChecks(
  role: ServerRole,
  version: string,
  checks: Record<string, Check>,
): Promise<HealthResponse> {
  const entries = await Promise.all(
    Object.entries(checks).map(async ([name, check]) => {
      try {
        await withTimeout(check);
        return [name, 'up'] as const;
      } catch {
        return [name, 'down'] as const;
      }
    }),
  );
  const result = Object.fromEntries(entries);
  return {
    status: entries.every(([, s]) => s === 'up') ? 'ok' : 'degraded',
    role,
    version,
    checks: result,
  };
}

export function dependencyChecks(conn: Connections): Record<string, Check> {
  return {
    postgres: async () => {
      await conn.pool.query('SELECT 1');
    },
    redis: async () => {
      await conn.redis.ping();
    },
  };
}
