// 개발 모드: tsc --watch로 빌드하고, 역할 3개를 node --watch로 띄운다.
// 사용: pnpm --filter @weave/server dev   (루트에서는 pnpm dev)
import { spawn, spawnSync } from 'node:child_process';

const tsc = ['exec', 'tsc', '-p', 'tsconfig.build.json'];
const first = spawnSync('pnpm', tsc, { stdio: 'inherit' });
if (first.status !== 0) process.exit(first.status ?? 1);

const children = [
  spawn('pnpm', [...tsc, '--watch', '--preserveWatchOutput'], { stdio: 'inherit' }),
  ...['api', 'gateway', 'worker'].map((role) =>
    spawn(
      process.execPath,
      ['--env-file-if-exists=../../.env', '--watch-path=dist', 'dist/main.js', `--role=${role}`],
      { stdio: 'inherit' },
    ),
  ),
];
const shutdown = () => children.forEach((c) => c.kill('SIGTERM'));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
