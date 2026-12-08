import { createDb, type Database } from '@weave/db';
import pg from 'pg';
import { Redis } from 'ioredis';
import type { Config } from '../../config.js';

export interface Connections {
  pool: pg.Pool;
  db: Database;
  redis: Redis;
  close(): Promise<void>;
}

export function createConnections(
  config: Pick<Config, 'WEAVE_DATABASE_URL' | 'WEAVE_REDIS_URL'>,
): Connections {
  const pool = new pg.Pool({ connectionString: config.WEAVE_DATABASE_URL, max: 10 });
  const redis = new Redis(config.WEAVE_REDIS_URL, { maxRetriesPerRequest: 2 });
  return {
    pool,
    db: createDb(pool),
    redis,
    async close() {
      await Promise.allSettled([pool.end(), redis.quit()]);
    },
  };
}
