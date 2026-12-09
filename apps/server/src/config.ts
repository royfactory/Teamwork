import { isIP } from 'node:net';
import { z } from 'zod';

// 환경변수는 여기서만 읽고 검증한다. 다른 곳에서 process.env를 직접 읽지 않는다.
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
/** `.env`의 빈 값(`KEY=`)은 설정하지 않은 것으로 본다 */
const unsetIfEmpty = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema);

/** 개발용 기본값 (.env.example과 같다). 운영에서 이 값이면 기동하지 않는다 */
export const DEV_S3 = { accessKey: 'weave-dev', secretKey: 'weave-dev-secret' } as const;
export const DEV_VAPID = {
  publicKey:
    'BGitOgsd9XMaV2I0OSvtF5nf-gAUQMY8ifd9G1umDuWms4nFbE1icbUuucNZKs2WhaYRLP8yNXfMWPU-1N21X_M',
  privateKey: 'azTbWQFs9BQ7CpBL9FmmZiKweASMi2yqg--xm2_R0ro',
} as const;
export const DEV_UNSUBSCRIBE_SECRET = 'weave-dev-unsubscribe-secret-change-me-0123';

/** .env.example에 있는 개발용 JWT 키. 운영에서 이 값이면 기동하지 않는다 */
export const DEV_JWT_SECRET = 'weave-dev-jwt-secret-change-me-0123456789';

/**
 * 리버스 프록시 신뢰 설정 (X-Forwarded-For로 req.ip를 정할지).
 * false(기본) | 홉 수(정수) | 프록시 IP·CIDR 쉼표 목록. "모두 신뢰(true)"는 허용하지 않는다 (IP Rate limit 우회)
 */
const TrustProxy = z
  .string()
  .trim()
  .transform((v, ctx): false | number | string[] => {
    if (v === '' || v === 'false') return false;
    if (/^\d+$/.test(v)) return Number(v);
    const list = v
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    const bad = list.filter((x) => {
      const [ip, bits, extra] = x.split('/');
      if (extra !== undefined || !ip || isIP(ip) === 0) return true;
      if (bits === undefined) return false;
      const max = isIP(ip) === 4 ? 32 : 128;
      return !/^\d+$/.test(bits) || Number(bits) > max;
    });
    if (list.length === 0 || bad.length > 0) {
      ctx.addIssue({
        code: 'custom',
        message: `false, 홉 수, 또는 IP/CIDR 쉼표 목록이어야 합니다${bad.length ? `: ${bad.join(', ')}` : ''}`,
      });
      return z.NEVER;
    }
    return list;
  });

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  WEAVE_API_PORT: z.coerce.number().int().positive().default(4000),
  WEAVE_GATEWAY_PORT: z.coerce.number().int().positive().default(4001),
  WEAVE_WEB_ORIGIN: z.url().default('http://localhost:5173'),
  /** 추가로 허용할 웹 origin (쉼표 구분). 예: 개발 VM을 워크숍 프록시(CloudFront)로 열 때. 운영에서는 쓰지 않는다 */
  WEAVE_EXTRA_WEB_ORIGINS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.url())),
  WEAVE_DATABASE_URL: z.url(),
  WEAVE_REDIS_URL: z.url(),
  WEAVE_LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  /** Access JWT 서명 키 (HS256). 32자 이상 */
  WEAVE_JWT_SECRET: z.string().min(32),
  /** 더미 계정 이메일·비밀번호 로그인 (Entra ID 연결 전 임시, 03 AUTH-02). 운영에서는 false */
  WEAVE_AUTH_PASSWORD_LOGIN: bool.optional(),
  /** Refresh 쿠키 Secure 속성. HTTPS가 아닌 로컬 개발에서만 false */
  WEAVE_COOKIE_SECURE: bool.optional(),
  /** MailProvider (02 §5): 개발 smtp(Mailpit), 테스트 memory. 운영에서는 memory를 쓸 수 없다 */
  WEAVE_MAIL_DRIVER: z.enum(['smtp', 'memory']).default('smtp'),
  WEAVE_SMTP_URL: z.string().default('smtp://localhost:1025'),
  WEAVE_MAIL_FROM: z.string().default('세아위브 <no-reply@sae-a.test>'),
  /**
   * WS-03 사내 전용: 초대 메일을 보낼 수 있는 이메일 도메인 (쉼표 목록). 개발·테스트 기본 sae-a.test,
   * 운영은 필수(비어 있으면 기동하지 않는다)
   */
  WEAVE_INVITE_EMAIL_DOMAINS: z.string().optional(),
  /** 리버스 프록시 신뢰: false(기본) | 홉 수 | IP·CIDR 목록 */
  WEAVE_TRUST_PROXY: TrustProxy.default(false),
  /** API의 외부 주소 (아바타 URL처럼 API가 직접 내려주는 절대 URL). 기본 http://localhost:{API_PORT}/api/v1 */
  WEAVE_PUBLIC_API_URL: z.url().optional(),
  /** StorageProvider (02 §5): 개발은 SeaweedFS(S3 호환, path-style) */
  WEAVE_STORAGE_DRIVER: z.enum(['s3']).default('s3'),
  WEAVE_S3_ENDPOINT: z.url().default('http://localhost:8333'),
  /** 브라우저가 업로드·다운로드할 때 쓰는 스토리지 주소 (서명 URL의 호스트). 없으면 WEAVE_S3_ENDPOINT */
  WEAVE_S3_PUBLIC_ENDPOINT: z.url().optional(),
  WEAVE_S3_REGION: z.string().default('us-east-1'),
  WEAVE_S3_BUCKET: z.string().min(3).default('weave-dev'),
  WEAVE_S3_ACCESS_KEY: z.string().min(1).default(DEV_S3.accessKey),
  WEAVE_S3_SECRET_KEY: z.string().min(1).default(DEV_S3.secretKey),
  /** SearchProvider (SRCH, 04 §8.4): MVP는 PostgreSQL + pg_bigm. 규모가 커지면 meilisearch를 추가한다 */
  WEAVE_SEARCH_DRIVER: z.enum(['postgres']).default('postgres'),
  /** PushProvider (NOTI-04): 개발 webpush(로컬 VAPID 키), 테스트 memory */
  WEAVE_PUSH_DRIVER: z.enum(['webpush', 'memory']).default('webpush'),
  WEAVE_PUSH_VAPID_PUBLIC_KEY: z.string().min(40).default(DEV_VAPID.publicKey),
  WEAVE_PUSH_VAPID_PRIVATE_KEY: z.string().min(20).default(DEV_VAPID.privateKey),
  WEAVE_PUSH_VAPID_SUBJECT: z
    .string()
    .regex(/^(mailto:|https:\/\/)/)
    .default('mailto:no-reply@sae-a.test'),
  /**
   * NOTI-04 Web Push endpoint 호스트 허용 목록 (쉼표, `*.`은 하위 호스트). 비우면 기본 브라우저 푸시 서비스
   * (fcm.googleapis.com, *.push.services.mozilla.com, *.notify.windows.com, web.push.apple.com …)
   */
  WEAVE_PUSH_ALLOWED_HOSTS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().regex(/^(\*\.)?[a-z0-9.-]+$/, '호스트 이름이어야 합니다'))),
  /** NOTI-06 이메일 수신 거부 링크 HMAC 키 (32자 이상). 운영 필수 */
  WEAVE_EMAIL_UNSUBSCRIBE_SECRET: z.string().min(32).default(DEV_UNSUBSCRIBE_SECRET),
  /** OPS(09 §5) `/metrics` 접근 토큰 (Bearer, 32자 이상). 비우면 /metrics를 끈다(404) */
  WEAVE_METRICS_TOKEN: unsetIfEmpty(z.string().min(32).optional()),
  /** OPS(09 §3) Worker의 헬스체크·메트릭 HTTP 포트. 0이면 열지 않는다 */
  WEAVE_WORKER_PORT: z.coerce.number().int().nonnegative().default(4002),
  /** OPS(09 §3) Worker 운영 포트를 열 주소. 기본: 운영 0.0.0.0(수집기·오케스트레이터가 붙는다), 그 밖 127.0.0.1 */
  WEAVE_OPS_HOST: unsetIfEmpty(z.string().min(1).optional()),
  /** OPS(09 §3) SIGTERM 뒤 readiness를 503으로 두고 기다리는 시간(로드밸런서가 빼는 동안). 기본: 운영 5초, 그 밖 0 */
  WEAVE_SHUTDOWN_DRAIN_MS: unsetIfEmpty(z.coerce.number().int().nonnegative().optional()),
  /** OPS(09 §3) 종료 전체 제한 시간. 넘으면 남은 작업을 버리고 끝낸다(오케스트레이터 유예 30초보다 짧게) */
  WEAVE_SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(25_000),
});
export type Config = Omit<
  z.infer<typeof Env>,
  | 'WEAVE_AUTH_PASSWORD_LOGIN'
  | 'WEAVE_COOKIE_SECURE'
  | 'WEAVE_INVITE_EMAIL_DOMAINS'
  | 'WEAVE_PUBLIC_API_URL'
  | 'WEAVE_SHUTDOWN_DRAIN_MS'
  | 'WEAVE_OPS_HOST'
> & {
  WEAVE_AUTH_PASSWORD_LOGIN: boolean;
  WEAVE_COOKIE_SECURE: boolean;
  /** 소문자, 중복 제거 */
  WEAVE_INVITE_EMAIL_DOMAINS: string[];
  WEAVE_PUBLIC_API_URL: string;
  WEAVE_SHUTDOWN_DRAIN_MS: number;
  WEAVE_OPS_HOST: string;
};

const DOMAIN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`환경변수가 올바르지 않습니다 (.env.example 참고):\n${issues}`);
  }
  const c = parsed.data;
  const prod = c.NODE_ENV === 'production';
  if (prod && (c.WEAVE_JWT_SECRET === DEV_JWT_SECRET || /change-me/i.test(c.WEAVE_JWT_SECRET)))
    throw new Error(
      '환경변수가 올바르지 않습니다 (.env.example 참고):\n  - WEAVE_JWT_SECRET: 운영에서 개발용 키를 쓸 수 없습니다',
    );
  const inviteDomains = [
    ...new Set(
      (c.WEAVE_INVITE_EMAIL_DOMAINS ?? (prod ? '' : 'sae-a.test'))
        .split(',')
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  const badDomains = inviteDomains.filter((d) => !DOMAIN.test(d));
  if ((prod && inviteDomains.length === 0) || badDomains.length > 0)
    throw new Error(
      `환경변수가 올바르지 않습니다 (.env.example 참고):\n  - WEAVE_INVITE_EMAIL_DOMAINS: ${
        badDomains.length
          ? `도메인 형식이 아닙니다: ${badDomains.join(', ')}`
          : '운영에서는 초대를 허용할 사내 도메인을 지정해야 합니다'
      }`,
    );
  if (prod) {
    const issues = productionIssues(c);
    if (issues.length > 0)
      throw new Error(
        `환경변수가 올바르지 않습니다 (.env.example 참고):\n${issues
          .map(([k, why]) => `  - ${k}: ${why}`)
          .join('\n')}`,
      );
  }
  return {
    ...c,
    WEAVE_AUTH_PASSWORD_LOGIN: c.WEAVE_AUTH_PASSWORD_LOGIN ?? !prod,
    WEAVE_COOKIE_SECURE: c.WEAVE_COOKIE_SECURE ?? prod,
    WEAVE_INVITE_EMAIL_DOMAINS: inviteDomains,
    WEAVE_PUBLIC_API_URL: c.WEAVE_PUBLIC_API_URL ?? `http://localhost:${c.WEAVE_API_PORT}/api/v1`,
    WEAVE_SHUTDOWN_DRAIN_MS: c.WEAVE_SHUTDOWN_DRAIN_MS ?? (prod ? 5_000 : 0),
    WEAVE_OPS_HOST: c.WEAVE_OPS_HOST ?? (prod ? '0.0.0.0' : '127.0.0.1'),
  };
}

/** .env.example·docker-compose의 개발 기본값 */
const DEV_DEFAULTS = {
  bucket: 'weave-dev',
  smtpUrl: 'smtp://localhost:1025',
  dbPassword: 'weave',
} as const;

const DEV_VALUE = '운영에서 개발·테스트용 값을 쓸 수 없습니다';
const HTTPS_ONLY = '운영에서는 HTTPS(Secure 쿠키)만 쓸 수 있습니다';

/**
 * 운영(NODE_ENV=production) 기동 거부 검사 (ADM-03·ADM-04, 09 §2). 문제가 있는 변수와 이유 목록.
 * 개발용 비밀값, 개발 기본 주소, https가 아닌 브라우저용 주소, 넓어진 CORS·WS origin을 막는다
 */
function productionIssues(c: z.infer<typeof Env>): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const add = (bad: boolean, key: string, why = DEV_VALUE) => {
    if (bad) out.push([key, why]);
  };
  const changeMe = (v: string) => /change-me/i.test(v);
  // 비밀값: 개발용 값이거나 서로 같은 값을 돌려 쓰면 안 된다
  add(c.WEAVE_S3_ACCESS_KEY === DEV_S3.accessKey, 'WEAVE_S3_ACCESS_KEY');
  add(c.WEAVE_S3_SECRET_KEY === DEV_S3.secretKey, 'WEAVE_S3_SECRET_KEY');
  add(c.WEAVE_PUSH_VAPID_PRIVATE_KEY === DEV_VAPID.privateKey, 'WEAVE_PUSH_VAPID_PRIVATE_KEY');
  add(c.WEAVE_PUSH_VAPID_PUBLIC_KEY === DEV_VAPID.publicKey, 'WEAVE_PUSH_VAPID_PUBLIC_KEY');
  add(
    c.WEAVE_EMAIL_UNSUBSCRIBE_SECRET === DEV_UNSUBSCRIBE_SECRET ||
      changeMe(c.WEAVE_EMAIL_UNSUBSCRIBE_SECRET),
    'WEAVE_EMAIL_UNSUBSCRIBE_SECRET',
  );
  add(!!c.WEAVE_METRICS_TOKEN && changeMe(c.WEAVE_METRICS_TOKEN), 'WEAVE_METRICS_TOKEN');
  // 비밀값 돌려쓰기: 문제가 된 변수 이름을 정확히 알려준다
  const REUSE = '비밀값을 다른 용도(JWT·수신 거부·메트릭)와 같이 쓸 수 없습니다';
  add(
    c.WEAVE_EMAIL_UNSUBSCRIBE_SECRET === c.WEAVE_JWT_SECRET,
    'WEAVE_EMAIL_UNSUBSCRIBE_SECRET',
    REUSE,
  );
  add(
    !!c.WEAVE_METRICS_TOKEN &&
      [c.WEAVE_JWT_SECRET, c.WEAVE_EMAIL_UNSUBSCRIBE_SECRET].includes(c.WEAVE_METRICS_TOKEN),
    'WEAVE_METRICS_TOKEN',
    REUSE,
  );
  add(c.WEAVE_PUSH_DRIVER === 'memory', 'WEAVE_PUSH_DRIVER');
  add(c.WEAVE_MAIL_DRIVER === 'memory', 'WEAVE_MAIL_DRIVER', '운영에서 memory는 쓸 수 없습니다');
  // 개발 기본 주소·이름이 그대로 남아 있으면 설정을 빠뜨린 것이다
  add(c.WEAVE_S3_BUCKET === DEV_DEFAULTS.bucket, 'WEAVE_S3_BUCKET');
  add(
    c.WEAVE_MAIL_DRIVER === 'smtp' && c.WEAVE_SMTP_URL === DEV_DEFAULTS.smtpUrl,
    'WEAVE_SMTP_URL',
    '운영에서 개발용 Mailpit 주소를 쓸 수 없습니다',
  );
  add(/\.test\b/i.test(c.WEAVE_MAIL_FROM), 'WEAVE_MAIL_FROM');
  add(/\.test\b/i.test(c.WEAVE_PUSH_VAPID_SUBJECT), 'WEAVE_PUSH_VAPID_SUBJECT');
  add(
    urlPassword(c.WEAVE_DATABASE_URL) === DEV_DEFAULTS.dbPassword,
    'WEAVE_DATABASE_URL',
    '운영에서 개발용 DB 비밀번호를 쓸 수 없습니다',
  );
  // ADM-04 운영은 HTTPS/WSS만: 브라우저가 쓰는 주소(웹, API, 스토리지 서명 URL)와 쿠키
  add(!c.WEAVE_WEB_ORIGIN.startsWith('https://'), 'WEAVE_WEB_ORIGIN', HTTPS_ONLY);
  add(
    !c.WEAVE_PUBLIC_API_URL,
    'WEAVE_PUBLIC_API_URL',
    '운영에서는 API 외부 주소(https)를 지정해야 합니다',
  );
  add(
    !!c.WEAVE_PUBLIC_API_URL && !c.WEAVE_PUBLIC_API_URL.startsWith('https://'),
    'WEAVE_PUBLIC_API_URL',
    HTTPS_ONLY,
  );
  add(
    !(c.WEAVE_S3_PUBLIC_ENDPOINT ?? c.WEAVE_S3_ENDPOINT).startsWith('https://'),
    c.WEAVE_S3_PUBLIC_ENDPOINT ? 'WEAVE_S3_PUBLIC_ENDPOINT' : 'WEAVE_S3_ENDPOINT',
    '브라우저가 쓰는 스토리지 주소(서명 URL)는 운영에서 https여야 합니다 (내부 주소가 http면 WEAVE_S3_PUBLIC_ENDPOINT를 https로)',
  );
  add(c.WEAVE_COOKIE_SECURE === false, 'WEAVE_COOKIE_SECURE', HTTPS_ONLY);
  // 개발 VM 프록시용 추가 origin은 운영에서 쓰지 않는다 (CORS·CSRF·WS Origin 허용 목록이 넓어진다)
  add(
    c.WEAVE_EXTRA_WEB_ORIGINS.length > 0,
    'WEAVE_EXTRA_WEB_ORIGINS',
    '운영에서는 쓸 수 없습니다 (개발 프록시 전용)',
  );
  return out;
}

function urlPassword(url: string): string | undefined {
  try {
    return decodeURIComponent(new URL(url).password) || undefined;
  } catch {
    return undefined;
  }
}

/** 기동은 하지만 운영에서 확인해야 할 설정 (main이 warn 로그로 남긴다, 09 §2) */
export function configWarnings(c: Config): string[] {
  if (c.NODE_ENV !== 'production') return [];
  const w: string[] = [];
  if (c.WEAVE_AUTH_PASSWORD_LOGIN)
    w.push(
      'WEAVE_AUTH_PASSWORD_LOGIN=true: 더미 계정 비밀번호 로그인이 켜져 있습니다 (Entra 연결 전 베타만, 08 R5)',
    );
  if (c.WEAVE_TRUST_PROXY === false)
    w.push(
      'WEAVE_TRUST_PROXY=false: 리버스 프록시 뒤라면 IP Rate limit이 프록시 IP 하나로 묶입니다',
    );
  if (!c.WEAVE_METRICS_TOKEN) w.push('WEAVE_METRICS_TOKEN 없음: /metrics가 꺼져 있습니다');
  if (['debug', 'trace'].includes(c.WEAVE_LOG_LEVEL))
    w.push(`WEAVE_LOG_LEVEL=${c.WEAVE_LOG_LEVEL}: 운영 로그 양이 많아집니다`);
  return w;
}
