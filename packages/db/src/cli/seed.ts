import { parseArgs } from 'node:util';
import { sql } from 'drizzle-orm';
import { createDb, createPool } from '../client.js';
import { SEED_EMAIL_DOMAIN, SEED_PASSWORD } from '../seed/data.js';
import { resetData, seed } from '../seed/seed.js';

// 사용: pnpm db:seed [-- --reset] [-- --messages=1000000]
const { values } = parseArgs({
  options: {
    reset: { type: 'boolean', default: false },
    messages: { type: 'string', default: '10000' },
  },
});
const url = process.env.WEAVE_DATABASE_URL;
if (!url) {
  console.error('WEAVE_DATABASE_URL이 없습니다 (.env.example 참고)');
  process.exit(1);
}
if (!/localhost|127\.0\.0\.1|postgres:5432/.test(url)) {
  console.error('시드는 로컬 개발 DB에서만 실행합니다.');
  process.exit(1);
}

const pool = createPool(url, 4);
const db = createDb(pool);
try {
  const [{ n }] = (await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM users`))
    .rows as [{ n: number }];
  if (n > 0 && !values.reset) {
    console.log(
      `이미 데이터가 있습니다 (users ${n}명). 지우고 다시 넣으려면: pnpm db:seed --reset`,
    );
  } else {
    if (values.reset) await resetData(db);
    const started = Date.now();
    await seed(db, { messages: Number(values.messages), log: (m) => console.log(`  ${m}`) });
    console.log(`seed done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    console.log(
      `로그인: alice@${SEED_EMAIL_DOMAIN} ~ dan@${SEED_EMAIL_DOMAIN} / 비밀번호 ${SEED_PASSWORD}`,
    );
  }
} finally {
  await pool.end();
}
