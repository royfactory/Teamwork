import { z } from 'zod';

export const ServerRole = z.enum(['api', 'gateway', 'worker']);
export type ServerRole = z.infer<typeof ServerRole>;

export const DependencyStatus = z.enum(['up', 'down']);

/** GET /api/v1/health (기반 세팅용. 운영 모니터링에도 쓴다) */
export const HealthResponse = z.object({
  status: z.enum(['ok', 'degraded']),
  role: ServerRole,
  version: z.string(),
  checks: z.record(z.string(), DependencyStatus),
});
export type HealthResponse = z.infer<typeof HealthResponse>;
