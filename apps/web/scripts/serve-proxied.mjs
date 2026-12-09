// 하위 경로 프록시(예: https://…cloudfront.net/code/ports/5180/) 뒤에서 세아위브를 열기 위한 개발용 서버.
// - 빌드 결과(dist-proxied, base = WEAVE_PUBLIC_BASE_PATH)를 서빙하고, SPA 경로는 index.html로 돌려준다
// - /api → API 서버, /ws → 게이트웨이로 넘긴다 (WebSocket 업그레이드 포함)
// - Refresh 쿠키의 Path(/api/v1/auth)를 기준 경로가 붙은 주소에 맞게 바꾼다
// - /s3 → 스토리지(Presigned 업로드·다운로드). 웹이 서명 URL의 스토리지 원점을 `{기준 경로}/s3`로 바꿔 보낸다.
//   내부 주소 기준으로 서명을 검증한 뒤 그대로 넘긴다 (s3-proxy.mjs)
// 프록시가 앞부분을 떼고 넘기든(/assets/…) 그대로 넘기든(/code/ports/5180/assets/…) 둘 다 처리한다.
// 사용: pnpm --filter @weave/web serve:proxied   (운영용 아님)
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createS3Relay } from './s3-proxy.mjs';

const DIST_DIR = fileURLToPath(new URL('../dist-proxied', import.meta.url));
// 기준 경로는 빌드 결과(index.html의 스크립트 경로)에서 읽는다 — 빌드와 실행의 값이 어긋나지 않게
const builtBase = (() => {
  try {
    const html = readFileSync(join(DIST_DIR, 'index.html'), 'utf8');
    return html.match(/src="([^"]*?)assets\//)?.[1];
  } catch {
    return undefined;
  }
})();
const BASE = (builtBase ?? process.env.WEAVE_PUBLIC_BASE_PATH ?? '/').replace(/\/?$/, '/'); // 끝 슬래시 보장
const PORT = Number(process.env.WEAVE_PROXIED_PORT ?? 5180);
const API = Number(process.env.WEAVE_API_PORT ?? 4000);
const GATEWAY = Number(process.env.WEAVE_GATEWAY_PORT ?? 4001);
const DIST = DIST_DIR;

// 저장소 루트 .env (이미 환경 변수에 있으면 그것을 쓴다)
const env = { ...process.env };
try {
  const text = readFileSync(fileURLToPath(new URL('../../../.env', import.meta.url)), 'utf8');
  for (const line of text.split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch {
  // .env가 없으면 환경 변수만 쓴다
}
const S3_MOUNT = '/s3';
// 서버가 서명에 쓰는 스토리지 주소 (공개 주소를 따로 정했으면 그것)
const s3Relay = createS3Relay({
  endpoint: env.WEAVE_S3_PUBLIC_ENDPOINT ?? env.WEAVE_S3_ENDPOINT ?? 'http://localhost:8333',
  accessKey: env.WEAVE_S3_ACCESS_KEY ?? '',
  secretKey: env.WEAVE_S3_SECRET_KEY ?? '',
  region: env.WEAVE_S3_REGION ?? 'us-east-1',
  mount: S3_MOUNT,
});
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

/** 기준 경로가 붙어 왔으면 뗀다 */
const PREFIXES = [BASE, `/ports/${PORT}/`];
const strip = (url) => {
  for (const p of PREFIXES) if (url.startsWith(p)) return '/' + url.slice(p.length);
  return url;
};

function proxyHttp(req, res, port) {
  const up = request(
    {
      host: '127.0.0.1',
      port,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: `localhost:${port}` },
    },
    (r) => {
      const headers = { ...r.headers };
      const cookies = headers['set-cookie'];
      if (cookies)
        headers['set-cookie'] = cookies.map((c) => c.replace(/Path=\/api\//i, `Path=${BASE}api/`));
      res.writeHead(r.statusCode ?? 502, headers);
      r.pipe(res);
    },
  );
  up.on('error', () => {
    res.writeHead(502).end();
  });
  req.pipe(up);
}

function serveStatic(req, res) {
  const path = decodeURIComponent(req.url.split('?')[0]);
  let file = normalize(join(DIST, path));
  if (!file.startsWith(DIST)) return res.writeHead(403).end();
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html'); // SPA
  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'cache-control': file.endsWith('index.html')
      ? 'no-cache'
      : 'public, max-age=31536000, immutable',
    'referrer-policy': 'strict-origin-when-cross-origin',
  });
  createReadStream(file).pipe(res);
}

const server = createServer((req, res) => {
  req.url = strip(req.url ?? '/');
  if (req.url.startsWith('/api/')) return proxyHttp(req, res, API);
  if (req.url.startsWith(`${S3_MOUNT}/`)) return s3Relay(req, res);
  return serveStatic(req, res);
});

// WebSocket: 업그레이드 요청을 게이트웨이로 그대로 넘기고 소켓을 잇는다
server.on('upgrade', (req, socket, head) => {
  const url = strip(req.url ?? '/');
  if (!url.startsWith('/ws')) return socket.destroy();
  const up = connect(GATEWAY, '127.0.0.1', () => {
    const headers = Object.entries(req.headers)
      .filter(([k]) => k !== 'host')
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
    up.write(
      [`GET ${url} HTTP/1.1`, `host: localhost:${GATEWAY}`, ...headers, '', ''].join('\r\n'),
    );
    if (head?.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  const close = () => {
    up.destroy();
    socket.destroy();
  };
  up.on('error', close);
  socket.on('error', close);
});

server.listen(PORT, '127.0.0.1', () =>
  console.log(
    `weave proxied: http://127.0.0.1:${PORT} (base ${BASE}) → api :${API}, ws :${GATEWAY}` +
      `, s3 ${S3_MOUNT} → ${env.WEAVE_S3_PUBLIC_ENDPOINT ?? env.WEAVE_S3_ENDPOINT ?? 'http://localhost:8333'}`,
  ),
);
