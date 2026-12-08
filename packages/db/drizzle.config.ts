import { defineConfig } from 'drizzle-kit';

// 빌드된 JS 스키마를 읽는다 (소스의 .js 확장자 import를 drizzle-kit 로더가 해석하지 못하는 문제를 피하기 위해).
// 순서: pnpm --filter @weave/db build → drizzle-kit generate
export default defineConfig({
  dialect: 'postgresql',
  schema: './dist/schema/index.js',
  out: './migrations',
  casing: 'snake_case',
  dbCredentials: {
    url: process.env.WEAVE_DATABASE_URL ?? 'postgres://weave:weave@localhost:5432/weave',
  },
});
