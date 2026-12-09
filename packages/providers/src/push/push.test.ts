import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createECDH, randomBytes } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkPushEndpoint, DEFAULT_PUSH_HOSTS, isPrivateAddress } from './endpoint.js';
import { pushProviderContract, samplePayload } from './contract.js';
import { createMemoryPushProvider } from './memory.js';
import { createWebPushProvider, generateVapidKeys } from './webpush.js';

// webpush: 로컬 HTTPS 서버를 푸시 서비스처럼 세워서 요청 모양(VAPID·암호화 헤더)과 응답 처리(201/410)를 확인한다.
// web-push는 항상 https로 보내므로, 이 테스트 프로세스에서만 일회용 자체 서명 인증서를 믿는다
let server: Server;
let base: string;
let certDir: string;
const seen: Array<{ url: string; headers: Record<string, unknown>; bodyLength: number }> = [];
beforeAll(async () => {
  certDir = mkdtempSync(join(tmpdir(), 'weave-push-test-'));
  const key = join(certDir, 'key.pem');
  const cert = join(certDir, 'cert.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      key,
      '-out',
      cert,
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
    ],
    { stdio: 'ignore' },
  );
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    let n = 0;
    req.on('data', (c: Buffer) => (n += c.length));
    req.on('end', () => {
      seen.push({ url: req.url ?? '', headers: req.headers, bodyLength: n });
      res.statusCode = req.url?.startsWith('/gone') ? 410 : 201;
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `https://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  rmSync(certDir, { recursive: true, force: true });
});

const browserKeys = () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { p256dh: ecdh.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') };
};
const vapid = generateVapidKeys();

pushProviderContract('webpush', async () => ({
  provider: createWebPushProvider({
    driver: 'webpush',
    vapidPublicKey: vapid.publicKey,
    vapidPrivateKey: vapid.privateKey,
    vapidSubject: 'mailto:dev@sae-a.test',
    // 테스트 전용: 로컬 푸시 서버 (443이 아닌 포트·사설 주소)
    allowedHosts: ['localhost'],
    allowPrivateAddresses: true,
  }),
  okTarget: { endpoint: `${base}/ok/1`, keys: browserKeys() },
  goneTarget: { endpoint: `${base}/gone/1`, keys: browserKeys() },
}));

pushProviderContract('memory', async () => {
  const provider = createMemoryPushProvider(vapid.publicKey, ['push.example']);
  provider.goneEndpoints.add('https://push.example/gone');
  return {
    provider,
    okTarget: { endpoint: 'https://push.example/ok', keys: browserKeys() },
    goneTarget: { endpoint: 'https://push.example/gone', keys: browserKeys() },
  };
});

it('NOTI-04 webpush는 본문을 암호화하고 VAPID 인증 헤더를 붙인다 (평문이 푸시 서비스로 가지 않는다)', () => {
  const req = seen.find((s) => s.url.startsWith('/ok'))!;
  expect(req.headers['content-encoding']).toBe('aes128gcm');
  expect(String(req.headers.authorization)).toMatch(/^vapid t=/);
  expect(req.bodyLength).toBeGreaterThan(JSON.stringify(samplePayload).length);
});

describe('NOTI-04 push endpoint 정책 (SSRF 방지)', () => {
  it('NOTI-04 허용한 푸시 서비스 호스트·https·443만, IP 리터럴·자격 증명은 거절', () => {
    const ok = (u: string) => checkPushEndpoint(u, DEFAULT_PUSH_HOSTS).ok;
    expect(ok('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(ok('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
    expect(ok('https://db5p.notify.windows.com/w/?token=x')).toBe(true);
    expect(ok('https://web.push.apple.com/QX')).toBe(true);
    expect(ok('http://fcm.googleapis.com/x')).toBe(false);
    expect(ok('https://fcm.googleapis.com.evil.example/x')).toBe(false);
    expect(ok('https://evilfcm.googleapis.com/x')).toBe(false);
    expect(ok('https://notify.windows.com/x')).toBe(false); // *.은 하위 호스트만
    expect(ok('https://127.0.0.1/x')).toBe(false);
    expect(ok('https://[::1]/x')).toBe(false);
    expect(ok('https://fcm.googleapis.com:8443/x')).toBe(false);
    expect(ok('https://u:p@fcm.googleapis.com/x')).toBe(false);
  });

  it('NOTI-04 사설·루프백·링크로컬·CGNAT·IPv4-mapped 주소를 가려낸다', () => {
    for (const ip of [
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.0.1',
      '127.0.0.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
    ])
      expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ['8.8.8.8', '142.250.1.1', '172.32.0.1', '2607:f8b0::1'])
      expect(isPrivateAddress(ip)).toBe(false);
  });

  it('NOTI-04 허용 호스트라도 사설 주소로 풀리면 연결하지 않는다 (연결할 때 검사)', async () => {
    const p = createWebPushProvider({
      driver: 'webpush',
      vapidPublicKey: vapid.publicKey,
      vapidPrivateKey: vapid.privateKey,
      vapidSubject: 'mailto:dev@sae-a.test',
      allowedHosts: ['localhost'],
    });
    const before = seen.length;
    expect(await p.validateEndpoint(`https://localhost/ok/2`)).toEqual({
      ok: false,
      reason: 'private_address',
    });
    expect(
      await p.send(
        { endpoint: `https://localhost:${new URL(base).port}/ok/2`, keys: browserKeys() },
        samplePayload,
      ),
    ).toBe('gone');
    expect(seen.length).toBe(before);
  });

  it('NOTI-04 응답 없는 서버(tarpit)에도 전체 시간 제한 안에 failed로 끝난다', async () => {
    const tarpit = createNetServer(() => {});
    await new Promise<void>((r) => tarpit.listen(0, '127.0.0.1', r));
    const port = (tarpit.address() as AddressInfo).port;
    const p = createWebPushProvider({
      driver: 'webpush',
      vapidPublicKey: vapid.publicKey,
      vapidPrivateKey: vapid.privateKey,
      vapidSubject: 'mailto:dev@sae-a.test',
      allowedHosts: ['localhost'],
      allowPrivateAddresses: true,
      timeoutMs: 500,
    });
    const t0 = Date.now();
    expect(
      await p.send({ endpoint: `https://localhost:${port}/x`, keys: browserKeys() }, samplePayload),
    ).toBe('failed');
    expect(Date.now() - t0).toBeLessThan(2_000);
    tarpit.close();
  });
});
