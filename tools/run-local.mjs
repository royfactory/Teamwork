// 로컬 실행 도우미 (run.bat이 부른다). Node 내장 모듈만 쓴다 — pnpm install 전에도 돌아야 한다.
//
//   node tools/run-local.mjs preflight   버전·.env·포트 점검 (문제가 있으면 exit 1)
//   node tools/run-local.mjs wait-open   API·웹이 뜰 때까지 기다렸다가 브라우저를 연다
//
// Windows 전용 코드는 브라우저 열기뿐이라 macOS·Linux에서도 점검용으로 쓸 수 있다.
import { execSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = join(root, '.env');
const compose = `docker compose -f infra/docker-compose.yml --env-file .env`;

const ok = (m) => console.log(`  [OK]   ${m}`);
const warn = (m) => console.log(`  [주의] ${m}`);
const fail = (m) => console.log(`  [실패] ${m}`);

function readEnv() {
  const env = {};
  if (!existsSync(envPath)) return env;
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return env;
}

function sh(cmd) {
  try {
    return execSync(cmd, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

/** 누군가 이미 그 포트에서 연결을 받고 있으면 true */
function isListening(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port });
    const done = (v) => {
      s.destroy();
      resolve(v);
    };
    s.setTimeout(700, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

const cmp = (a, b) => {
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
};
const parseVer = (v) => v.replace(/^v/, '').split('.').map(Number);

async function preflight() {
  let failed = false;
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

  // ── Node ──
  const minNode = /(\d+\.\d+\.\d+)/.exec(pkg.engines?.node ?? '')?.[1] ?? '22.12.0';
  const wantMajor = readFileSync(join(root, '.nvmrc'), 'utf8').trim();
  const nodeVer = process.versions.node;
  if (cmp(parseVer(nodeVer), parseVer(minNode)) < 0) {
    fail(
      `Node.js ${nodeVer} — ${minNode} 이상이 필요합니다. https://nodejs.org 에서 Node.js ${wantMajor} LTS 설치`,
    );
    failed = true;
  } else if (String(parseVer(nodeVer)[0]) !== wantMajor) {
    warn(
      `Node.js ${nodeVer} — 팀 기준은 ${wantMajor}.x 입니다(.nvmrc). 동작은 하지만 결과가 다를 수 있습니다`,
    );
  } else ok(`Node.js ${nodeVer}`);

  // ── pnpm ──
  const wantPnpm = /pnpm@([\d.]+)/.exec(pkg.packageManager ?? '')?.[1];
  const pnpmVer = sh('pnpm -v');
  if (!pnpmVer) {
    fail('pnpm을 실행할 수 없습니다');
    failed = true;
  } else if (wantPnpm && pnpmVer !== wantPnpm) {
    warn(
      `pnpm ${pnpmVer} — 기준은 ${wantPnpm} 입니다. 다르면 lockfile 검사에서 실패할 수 있습니다 (npm i -g pnpm@${wantPnpm})`,
    );
  } else ok(`pnpm ${pnpmVer}`);

  // ── .env ──
  if (!existsSync(envPath)) {
    copyFileSync(join(root, '.env.example'), envPath);
    ok('.env 가 없어서 .env.example 을 복사했습니다 (개발용 더미 값)');
  } else ok('.env 있음');
  const env = readEnv();

  // ── 포트 ──
  // 인프라 컨테이너가 이미 떠 있으면 그 포트는 우리 것이다
  const running = new Set(
    (sh(`${compose} ps --status running --services`) ?? '').split(/\r?\n/).filter(Boolean),
  );
  const ports = [
    ['WEAVE_PG_PORT', 5432, 'postgres', 'PostgreSQL'],
    ['WEAVE_REDIS_PORT', 6379, 'redis', 'Redis'],
    ['WEAVE_S3_PORT', 8333, 'storage', '스토리지(S3)'],
    ['WEAVE_S3_UI_PORT', 8888, 'storage', '스토리지 UI'],
    ['WEAVE_SMTP_PORT', 1025, 'mailpit', 'Mailpit SMTP'],
    ['WEAVE_MAIL_UI_PORT', 8025, 'mailpit', 'Mailpit UI'],
    ['WEAVE_OIDC_PORT', 9080, 'mock-oauth', 'Mock OAuth'],
    ['WEAVE_API_PORT', 4000, null, 'API 서버'],
    ['WEAVE_GATEWAY_PORT', 4001, null, 'Gateway(WebSocket)'],
    ['WEAVE_WORKER_PORT', 4002, null, 'Worker'],
    [
      null,
      Number(new URL(env.WEAVE_WEB_ORIGIN || 'http://localhost:5173').port || 5173),
      null,
      '웹(Vite)',
    ],
  ];
  const busy = [];
  for (const [key, def, service, label] of ports) {
    const port = Number((key && env[key]) || def);
    if (!port) continue; // WORKER_PORT=0 이면 열지 않는다
    if (service && running.has(service)) continue;
    if (await isListening(port)) busy.push({ port, key, label, app: !service });
  }
  if (busy.length === 0) ok('필요한 포트가 모두 비어 있습니다');
  for (const b of busy) {
    fail(
      `포트 ${b.port}(${b.label})를 다른 프로그램이 쓰고 있습니다.` +
        (b.app
          ? ' 이전에 띄운 개발 서버가 남아 있으면 그 창을 닫으세요.'
          : ` .env 의 ${b.key} 를 다른 번호로 바꾸세요` +
            (b.key === 'WEAVE_PG_PORT'
              ? ' (WEAVE_DATABASE_URL 의 포트도 함께).'
              : b.key === 'WEAVE_REDIS_PORT'
                ? ' (WEAVE_REDIS_URL 도 함께).'
                : '.')),
    );
    console.log(
      `         누가 쓰는지: netstat -ano | findstr :${b.port}  →  tasklist /fi "PID eq <PID>"`,
    );
  }
  if (busy.length) failed = true;

  process.exit(failed ? 1 : 0);
}

async function waitOpen() {
  const env = readEnv();
  const api = `http://localhost:${env.WEAVE_API_PORT || 4000}/api/v1/health`;
  const web = env.WEAVE_WEB_ORIGIN || 'http://localhost:5173';
  const deadline = Date.now() + 5 * 60_000; // 첫 실행은 패키지 빌드 때문에 오래 걸린다
  const up = async (url) => {
    try {
      return (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok;
    } catch {
      return false;
    }
  };
  while (Date.now() < deadline) {
    if ((await up(api)) && (await up(web))) {
      console.log(`\n  ==> 준비 완료: ${web}  (브라우저를 엽니다)\n`);
      if (process.platform === 'win32')
        spawn('cmd', ['/c', 'start', '', web], { detached: true, stdio: 'ignore' }).unref();
      else if (process.platform === 'darwin')
        spawn('open', [web], { detached: true, stdio: 'ignore' }).unref();
      return;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  console.log(
    `\n  [주의] 5분 안에 서버가 응답하지 않았습니다. 위 로그의 오류를 확인하세요 (${api})\n`,
  );
}

const cmd = process.argv[2];
if (cmd === 'preflight') await preflight();
else if (cmd === 'wait-open') await waitOpen();
else {
  console.error('사용: node tools/run-local.mjs <preflight|wait-open>');
  process.exit(2);
}
