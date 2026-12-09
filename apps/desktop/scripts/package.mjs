// 설치 파일 만들기: 환경변수 검사 → main·preload 묶기 → 아이콘 → electron-builder (인자는 그대로 넘긴다, 예: --dir)
// 배포 빌드: WEAVE_WEB_ORIGIN, WEAVE_DESKTOP_UPDATE_FEED(둘 다 https)가 필요하다 (packaging-env.mjs)
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packagingPlan } from './packaging-env.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const brandDir = path.resolve(root, '../../packages/ui/assets/brand');
const brandSvgs = existsSync(brandDir)
  ? readdirSync(brandDir).filter((f) => f.toLowerCase().endsWith('.svg'))
  : [];
const plan = packagingPlan(process.env, args, { brandSvgs });
for (const w of plan.warnings) console.warn(`⚠ ${w}`);
if (plan.errors.length > 0) {
  for (const e of plan.errors) console.error(`✗ ${e}`);
  process.exit(1);
}
const run = (cmd, a, env) => {
  const r = spawnSync(cmd, a, {
    cwd: root,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
run(process.execPath, ['scripts/build.mjs'], process.env);
run(process.execPath, ['scripts/build.mjs', '--icons'], process.env);
run(
  'pnpm',
  ['exec', 'electron-builder', '--config', 'electron-builder.yml', ...args],
  plan.builderEnv,
);
