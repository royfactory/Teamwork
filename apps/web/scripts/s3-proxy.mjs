// 개발용: 하위 경로 프록시 뒤에서 스토리지(SeaweedFS S3) Presigned URL을 쓰기 위한 중계.
// 서버는 내부 스토리지 주소(http://localhost:8333)로 서명한다. 하위 경로로 빌드한 웹은 그 원점을
// `{기준 경로}/s3`로 바꿔 요청하고(lib/basePath.ts viaBasePath), 이 중계가 접두어를 떼어 내부로 넘긴다.
// 넘기기 전에 내부 주소 기준으로 서명을 검증한다(변조·다른 키·만료는 403) — 서명 없는 접근을 열어 주지 않는다.
// 운영용이 아니다.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { request } from 'node:http';

const enc = (s) =>
  encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const hmac = (k, s) => createHmac('sha256', k).update(s).digest();

/** query 문자열 → [키, 값] (디코드) */
function parseQuery(q) {
  return q
    .split('&')
    .filter(Boolean)
    .map((kv) => {
      const i = kv.indexOf('=');
      const k = i < 0 ? kv : kv.slice(0, i);
      const v = i < 0 ? '' : kv.slice(i + 1);
      return [decodeURIComponent(k.replace(/\+/g, ' ')), decodeURIComponent(v.replace(/\+/g, ' '))];
    });
}

/** SigV4 query 서명 (S3, UNSIGNED-PAYLOAD) */
export function presignSignature({ method, path, query, headers, secretKey, region, amzDate }) {
  const canonicalQuery = query
    .filter(([k]) => k !== 'X-Amz-Signature')
    .map(([k, v]) => [enc(k), enc(v)])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((n) => `${n}:${String(headers[n]).trim()}\n`).join('');
  const canonical = [
    method,
    path,
    canonicalQuery,
    canonicalHeaders,
    names.join(';'),
    'UNSIGNED-PAYLOAD',
  ].join('\n');
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${secretKey}`, date), region), 's3'), 'aws4_request');
  return createHmac('sha256', key).update(toSign).digest('hex');
}

function amzTime(s) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(s ?? '');
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
}

/**
 * @param {{ endpoint: string, accessKey: string, secretKey: string, region: string, mount: string }} cfg
 *   endpoint: 서버가 서명에 쓴 스토리지 주소(내부, 예 http://localhost:8333)
 *   mount: 프록시 안 경로 접두어 (기준 경로를 뗀 뒤, 예 "/s3")
 */
export function createS3Relay(cfg) {
  const inner = new URL(cfg.endpoint);
  const innerPath = inner.pathname.replace(/\/$/, '');

  return function relay(req, res) {
    const [rawPath, rawQuery = ''] = req.url.split('?');
    const rest = rawPath.slice(cfg.mount.length) || '/';
    const query = parseQuery(rawQuery);
    const q = Object.fromEntries(query);
    const fail = (code, why) => {
      res.writeHead(code, { 'content-type': 'text/plain' }).end(why);
    };
    // 1. 서버가 내부 주소로 서명한 URL인지 검증한다 (Host = 내부 호스트, 경로 = 접두어를 뗀 경로, 쿼리 그대로).
    //    서명 헤더 목록은 X-Amz-SignedHeaders를 따른다 (content-length 고정 등 서버 변경에 맞춘다)
    if (q['X-Amz-Algorithm'] !== 'AWS4-HMAC-SHA256' || !q['X-Amz-Signature'])
      return fail(403, 'unsigned');
    const cred = (q['X-Amz-Credential'] ?? '').split('/');
    if (cred[0] !== cfg.accessKey || cred[2] !== cfg.region || cred[3] !== 's3')
      return fail(403, 'credential');
    const signedAt = amzTime(q['X-Amz-Date']);
    const expires = Number(q['X-Amz-Expires']);
    if (!Number.isFinite(signedAt) || !(expires > 0) || Date.now() > signedAt + expires * 1000)
      return fail(403, 'expired');
    const names = (q['X-Amz-SignedHeaders'] ?? '').split(';').filter(Boolean);
    if (!names.includes('host')) return fail(403, 'host not signed');
    const headerOf = (n) => (n === 'host' ? inner.host : req.headers[n]);
    if (names.some((n) => headerOf(n) === undefined)) return fail(403, 'missing signed header');
    const expected = presignSignature({
      method: req.method,
      path: `${innerPath}${rest}`,
      query,
      headers: Object.fromEntries(names.map((n) => [n, headerOf(n)])),
      secretKey: cfg.secretKey,
      region: cfg.region,
      amzDate: q['X-Amz-Date'],
    });
    const got = Buffer.from(q['X-Amz-Signature'], 'hex');
    const want = Buffer.from(expected, 'hex');
    if (got.length !== want.length || !timingSafeEqual(got, want)) return fail(403, 'signature');

    // 2. 그대로 내부로 넘긴다 (다시 서명하지 않는다 — 스토리지도 같은 서명을 검사한다)
    const fwd = { ...req.headers, host: inner.host };
    for (const h of ['origin', 'referer', 'cookie', 'authorization']) delete fwd[h];
    const up = request(
      {
        host: inner.hostname,
        port: inner.port || 80,
        path: `${innerPath}${rest}${rawQuery ? `?${rawQuery}` : ''}`,
        method: req.method,
        headers: fwd,
      },
      (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      },
    );
    up.on('error', () => fail(502, 'storage unreachable'));
    req.pipe(up);
  };
}
