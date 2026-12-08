import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema/index.js';
import { events } from './events-table.js';

const fullSchema = { ...schema, events };
export type Database = NodePgDatabase<typeof fullSchema>;

/** TS 속성은 camelCase, DB 컬럼은 snake_case (05 §1) */
export function createDb(pool: pg.Pool): Database {
  return drizzle({ client: pool, schema: fullSchema, casing: 'snake_case' });
}

export function createPool(connectionString: string, max = 10): pg.Pool {
  return new pg.Pool({ connectionString, max });
}
