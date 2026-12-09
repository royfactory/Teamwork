// 부하 테스트 사용자 로그인 → access token 목록 (k6가 연결 직전에 이 토큰으로 WS 티켓을 받는다)
//
//   node tests/load/prep/login.mjs [users.csv] [users.json]
//   환경변수: WEAVE_LOAD_API (기본 http://localhost:4100/api/v1), CONCURRENCY (기본 12)
//
// - 로그인 IP 한도(30/분, ADM-04)를 피하려고 사용자마다 다른 X-Forwarded-For를 보낸다.
//   서버가 WEAVE_TRUST_PROXY=1일 때만 의미가 있다 (부하 인스턴스 전용 설정, instance.sh).
// - access token은 15분짜리다(AUTH-02). 부하 시나리오 바로 전에 실행한다.
import { readFileSync, writeFileSync } from 'node:fs';

const [csvPath = '/tmp/weave-load/data/users.csv', outPath = '/tmp/weave-load/data/users.json'] =
  process.argv.slice(2);
const API = process.env.WEAVE_LOAD_API ?? 'http://localhost:4100/api/v1';
const ORIGIN = process.env.WEAVE_LOAD_ORIGIN ?? 'http://localhost:5173';
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 12);
const PASSWORD = 'weave-dev-1234';

const rows = readFileSync(csvPath, 'utf8')
  .trim()
  .split('\n')
  .map((l) => {
    const [i, email, userId, wid, generalId, fanId] = l.split(',');
    return { i: Number(i), email, userId, wid, generalId, fanId };
  });

const out = new Array(rows.length);
let next = 0;
let failed = 0;
const started = Date.now();
async function worker() {
  for (;;) {
    const k = next++;
    if (k >= rows.length) return;
    const r = rows[k];
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${API}/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: ORIGIN,
          'x-forwarded-for': `10.${(r.i >> 16) & 255}.${(r.i >> 8) & 255}.${r.i & 255}`,
        },
        body: JSON.stringify({ email: r.email, password: PASSWORD, clientType: 'web' }),
      });
      if (res.status === 200) {
        const body = await res.json();
        if (body.user.id !== r.userId) throw new Error(`user mismatch ${r.email}`);
        out[k] = { ...r, token: body.accessToken };
        break;
      }
      if (attempt >= 3) {
        failed++;
        console.error(`login failed ${r.email}: ${res.status} ${await res.text()}`);
        break;
      }
      await new Promise((ok) => setTimeout(ok, 1000 * (attempt + 1)));
    }
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
const users = out.filter(Boolean);
writeFileSync(outPath, JSON.stringify({ createdAt: new Date().toISOString(), users }));
console.log(
  `logged in ${users.length}/${rows.length} (failed ${failed}) in ${((Date.now() - started) / 1000).toFixed(1)}s → ${outPath}`,
);
if (failed > 0) process.exit(1);
