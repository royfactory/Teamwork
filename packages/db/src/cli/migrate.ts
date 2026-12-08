import { createPool } from '../client.js';
import { runMigrations } from '../migrate.js';

const url = process.env.WEAVE_DATABASE_URL;
if (!url) {
  console.error('WEAVE_DATABASE_URL이 없습니다 (.env.example 참고)');
  process.exit(1);
}
const pool = createPool(url, 1);
try {
  await runMigrations(pool);
  console.log('migrations applied');
} finally {
  await pool.end();
}
