import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { isIP } from 'node:net';

// NOTI-04 Web Push endpoint 정책 (SSRF 방지): 허용한 푸시 서비스 호스트만, 사설·루프백·링크로컬 주소로는 연결하지 않는다

/** 브라우저 푸시 서비스 (Chrome·Edge(FCM), Firefox(Mozilla), Edge 레거시(WNS), Safari(Apple)) */
export const DEFAULT_PUSH_HOSTS = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  '*.push.services.mozilla.com',
  '*.notify.windows.com',
  'web.push.apple.com',
  '*.push.apple.com',
] as const;

/** `*.example.com`은 하위 호스트만(example.com 자체는 아님), 그 밖에는 정확히 같은 호스트 */
export function isAllowedPushHost(host: string, allowed: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return allowed.some((a) => {
    const p = a.toLowerCase();
    return p.startsWith('*.') ? h.endsWith(p.slice(1)) && h.length > p.length - 1 : h === p;
  });
}

function v4ToInt(ip: string): number {
  return ip.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
}
const inV4 = (ip: string, cidr: string) => {
  const [base, bits] = cidr.split('/') as [string, string];
  const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return (v4ToInt(ip) & mask) === (v4ToInt(base) & mask);
};
const PRIVATE_V4 = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '224.0.0.0/4',
  '240.0.0.0/4',
];

/** 공인 인터넷이 아닌 주소인가 (사설, 루프백, 링크로컬, CGNAT, 멀티캐스트, IPv4-mapped 포함) */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return PRIVATE_V4.some((c) => inV4(ip, c));
  if (v !== 6) return true;
  const a = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (mapped) return isPrivateAddress(mapped[1]!);
  return (
    a === '::' ||
    a === '::1' ||
    /^f[cd]/.test(a) || // fc00::/7
    /^fe[89ab]/.test(a) || // fe80::/10
    /^ff/.test(a) // 멀티캐스트
  );
}

export type EndpointCheck = { ok: true; host: string } | { ok: false; reason: string };

/** 구독할 때와 보낼 때 모두 쓰는 정적 검사: https, 허용 호스트, IP 리터럴 금지, 기본 포트만 */
export function checkPushEndpoint(
  endpoint: string,
  allowedHosts: readonly string[],
  opts: { allowAnyPort?: boolean } = {},
): EndpointCheck {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return { ok: false, reason: 'invalid_url' };
  }
  if (u.protocol !== 'https:') return { ok: false, reason: 'not_https' };
  if (u.username || u.password) return { ok: false, reason: 'credentials' };
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return { ok: false, reason: 'ip_literal' };
  if (u.port && u.port !== '443' && !opts.allowAnyPort) return { ok: false, reason: 'port' };
  if (!isAllowedPushHost(host, allowedHosts)) return { ok: false, reason: 'host_not_allowed' };
  return { ok: true, host };
}

/**
 * 연결할 때 실제로 고른 주소가 사설 대역이면 막는 lookup (https.Agent에 넣는다). 검사와 연결 사이에 DNS가 바뀌어도(rebinding) 막힌다.
 * allowPrivate는 테스트에서 로컬 푸시 서버를 쓸 때만
 */
export function safeLookup(allowPrivate: boolean) {
  return (
    hostname: string,
    options: { all?: boolean; family?: number } | number | undefined,
    callback: (
      err: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number,
    ) => void,
  ) => {
    const opts = typeof options === 'number' ? { family: options } : (options ?? {});
    dnsLookup(hostname, { ...opts, all: true }, (err, addresses) => {
      if (err) return callback(err, '', 0);
      const list = addresses as LookupAddress[];
      const bad = !allowPrivate && list.some((a) => isPrivateAddress(a.address));
      if (bad || list.length === 0) {
        const e = new Error(
          `push endpoint resolves to a non-public address: ${hostname}`,
        ) as NodeJS.ErrnoException;
        e.code = 'EPUSHPRIVATE';
        return callback(e, '', 0);
      }
      if (opts.all) return callback(null, list);
      return callback(null, list[0]!.address, list[0]!.family);
    });
  };
}

/** 구독할 때: 정적 검사 + DNS 결과가 모두 공인 주소인지 */
export async function resolvePushEndpoint(
  endpoint: string,
  allowedHosts: readonly string[],
  allowPrivate = false,
): Promise<EndpointCheck> {
  const c = checkPushEndpoint(endpoint, allowedHosts, { allowAnyPort: allowPrivate });
  if (!c.ok || allowPrivate) return c;
  return new Promise((resolve) => {
    dnsLookup(c.host, { all: true }, (err, addresses) => {
      if (err || addresses.length === 0) return resolve({ ok: false, reason: 'dns' });
      if (addresses.some((a) => isPrivateAddress(a.address)))
        return resolve({ ok: false, reason: 'private_address' });
      resolve(c);
    });
  });
}
