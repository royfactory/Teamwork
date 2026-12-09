import type { StorageProvider } from '@weave/providers';
import type { HealthResponse, ServerRole } from '@weave/shared';
import type { Connections } from '../../common/infra/connections.js';
import { lifecycle } from '../../common/infra/lifecycle.js';

export type Check = () => Promise<void>;

const TIMEOUT_MS = 2_000;
/** readiness 스토리지 확인에 쓰는 없는 키 (HEAD → 404면 연결·인증은 정상) */
export const STORAGE_PROBE_KEY = '_health/probe';

function withTimeout(check: Check): Promise<void> {
  let t: NodeJS.Timeout | undefined;
  return Promise.race([
    check(),
    new Promise<void>((_, reject) => {
      t = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(t));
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

/**
 * liveness (09 §3): 프로세스가 응답하는지만 본다. 의존성(DB·Redis)이 내려가도 200 —
 * 그때 재시작해도 낫지 않고 모든 인스턴스가 함께 재시작되기 때문이다
 */
export function liveness(role: ServerRole, version: string): HealthResponse {
  return { status: 'ok', role, version, checks: {} };
}

/** readiness 의존성: postgres, redis, (스토리지를 쓰는 역할) storage, 그리고 종료 중이 아닌지 */
export function readinessChecks(
  conn: Pick<Connections, 'pool' | 'redis'>,
  storage?: Pick<StorageProvider, 'head'>,
): Record<string, Check> {
  return {
    ...dependencyChecks(conn),
    ...(storage ? { storage: async () => void (await storage.head(STORAGE_PROBE_KEY)) } : {}),
    accepting: async () => {
      if (lifecycle.draining) throw new Error('draining');
    },
  };
}

export function dependencyChecks(conn: Pick<Connections, 'pool' | 'redis'>): Record<string, Check> {
  return {
    postgres: async () => {
      await conn.pool.query('SELECT 1');
    },
    redis: async () => {
      await conn.redis.ping();
    },
  };
}

/** readiness 결과를 잠깐 재사용하는 시간 (외부에서 /health/ready를 자주 불러도 DB·Redis·스토리지에 부하를 주지 않게) */
export const READINESS_CACHE_MS = 1_000;

/**
 * 09 §3 readiness: 의존성 결과는 READINESS_CACHE_MS 동안 재사용하고(동시 요청도 한 번만 확인), 종료 중 여부는 매번 본다
 */
export function readinessProbe(
  role: ServerRole,
  version: string,
  conn: Pick<Connections, 'pool' | 'redis'>,
  storage?: Pick<StorageProvider, 'head'>,
  ttlMs = READINESS_CACHE_MS,
): () => Promise<HealthResponse> {
  const { accepting: _live, ...deps } = readinessChecks(conn, storage);
  let cached: { at: number; result: Promise<HealthResponse> } | undefined;
  return async () => {
    const now = Date.now();
    if (!cached || now - cached.at >= ttlMs)
      cached = { at: now, result: runHealthChecks(role, version, deps) };
    const r = await cached.result;
    const accepting = lifecycle.draining ? 'down' : 'up';
    return {
      ...r,
      status: r.status === 'ok' && accepting === 'up' ? 'ok' : 'degraded',
      checks: { ...r.checks, accepting },
    };
  };
}
