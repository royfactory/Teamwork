// main·preload를 각각 CJS 한 파일로 묶는다. sandbox preload는 상대 경로 require를 못 하므로 묶어야 한다.
// --icons: build/icon.png(1024)·build/icons/*.png를 그린다 (06 §6, 임시 심볼 — src/main/icons.ts 참고)
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';
import { build } from 'esbuild';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, 'dist');
const icons = process.argv.includes('--icons');

// 설치 파일에 박을 값 (빌드하는 셸의 환경변수). 개발 실행은 실행할 때 환경변수로 덮을 수 있다(config.ts)
const KEYS = [
  'WEAVE_WEB_ORIGIN',
  'WEAVE_DESKTOP_START_URL',
  'WEAVE_DESKTOP_AUTH_ORIGINS',
  'WEAVE_DESKTOP_STORAGE_ORIGINS',
  'WEAVE_DESKTOP_UPDATE_FEED',
];
const built = Object.fromEntries(
  KEYS.filter((k) => process.env[k]).map((k) => [k, process.env[k]]),
);

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: true,
  external: ['electron'],
  logLevel: 'warning',
  absWorkingDir: root,
};

if (icons) {
  const tmp = path.join(root, 'node_modules', '.cache', 'weave-icons.cjs');
  await build({ ...common, entryPoints: ['src/main/icons.ts'], outfile: tmp, sourcemap: false });
  const m = createRequire(pathToFileURL(tmp))(tmp);
  const dir = path.join(root, 'build', 'icons');
  mkdirSync(dir, { recursive: true });
  const png = (r) => m.encodePng(r, deflateSync);
  writeFileSync(path.join(root, 'build', 'icon.png'), png(m.drawAppIcon(1024)));
  for (const s of [16, 32, 48, 64, 128, 256, 512])
    writeFileSync(path.join(dir, `${s}x${s}.png`), png(m.drawAppIcon(s)));
  console.log('아이콘 생성: build/icon.png, build/icons/ (임시 심볼)');
} else {
  rmSync(out, { recursive: true, force: true });
  await Promise.all([
    build({
      ...common,
      entryPoints: ['src/main/main.ts'],
      outfile: path.join(out, 'main.cjs'),
      define: { __WEAVE_BUILD_CONFIG__: JSON.stringify(built) },
    }),
    build({
      ...common,
      entryPoints: ['src/preload/preload.ts'],
      outfile: path.join(out, 'preload.cjs'),
    }),
  ]);
  console.log(
    `빌드: dist/main.cjs, dist/preload.cjs (WEAVE_WEB_ORIGIN=${built.WEAVE_WEB_ORIGIN ?? '기본 http://localhost:5173'})`,
  );
}
