// 개발 모드: tsc --watch로 빌드하고, 역할 3개를 node --watch로 띄운다.
// 사용: pnpm --filter @weave/server dev   (루트에서는 pnpm dev)
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

// tsc는 `pnpm exec` 대신 node로 직접 실행한다. Windows에서는 pnpm이 pnpm.cmd라서
// shell 없이 spawn('pnpm')하면 ENOENT/EINVAL로 실패한다(Node 20.12+ 보안 변경).
const tscBin = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const tsc = [tscBin, '-p', 'tsconfig.build.json'];
const first = spawnSync(process.execPath, tsc, { stdio: 'inherit' });
if (first.status !== 0) process.exit(first.status ?? 1);

const children = [
  spawn(process.execPath, [...tsc, '--watch', '--preserveWatchOutput'], { stdio: 'inherit' }),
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
