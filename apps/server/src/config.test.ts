import { describe, expect, it } from 'vitest';
import { DEV_JWT_SECRET, loadConfig } from './config.js';

/** 운영에서 필수인 비밀값 (개발 기본값이 아닌 것) */
const PROD_SECRETS = {
  WEAVE_S3_ACCESS_KEY: 'prod-access',
  WEAVE_S3_SECRET_KEY: 'prod-secret-value',
  WEAVE_PUSH_VAPID_PUBLIC_KEY: 'B'.repeat(87),
  WEAVE_PUSH_VAPID_PRIVATE_KEY: 'p'.repeat(43),
  WEAVE_EMAIL_UNSUBSCRIBE_SECRET: 'u'.repeat(40),
  // ADM-04 운영은 HTTPS만
  WEAVE_WEB_ORIGIN: 'https://weave.sae-a.com',
};

const base = {
  WEAVE_DATABASE_URL: 'postgres://weave:weave@localhost:5432/weave',
  WEAVE_REDIS_URL: 'redis://localhost:6379',
  WEAVE_JWT_SECRET: 'x'.repeat(32),
};

describe('서버 환경변수', () => {
  it('필수 값만 있으면 나머지는 기본값을 쓴다', () => {
    const c = loadConfig(base);
    expect(c.WEAVE_API_PORT).toBe(4000);
    expect(c.WEAVE_GATEWAY_PORT).toBe(4001);
    expect(c.WEAVE_WEB_ORIGIN).toBe('http://localhost:5173');
  });

  it('포트 문자열은 숫자로 바꾼다', () => {
    expect(loadConfig({ ...base, WEAVE_API_PORT: '4100' }).WEAVE_API_PORT).toBe(4100);
  });

  it('필수 값이 없으면 어떤 변수인지 알려준다', () => {
    expect(() => loadConfig({})).toThrow(/WEAVE_DATABASE_URL/);
  });

  it('JWT 키가 32자보다 짧으면 거절한다', () => {
    expect(() => loadConfig({ ...base, WEAVE_JWT_SECRET: 'short' })).toThrow(/WEAVE_JWT_SECRET/);
  });

  it('AUTH-02 더미 계정 로그인은 개발에서 켜지고 운영에서는 기본으로 꺼진다', () => {
    expect(loadConfig(base).WEAVE_AUTH_PASSWORD_LOGIN).toBe(true);
    expect(
      loadConfig({
        ...base,
        ...PROD_SECRETS,
        NODE_ENV: 'production',
        WEAVE_INVITE_EMAIL_DOMAINS: 'sae-a.com',
      }).WEAVE_AUTH_PASSWORD_LOGIN,
    ).toBe(false);
    expect(
      loadConfig({
        ...base,
        ...PROD_SECRETS,
        NODE_ENV: 'production',
        WEAVE_INVITE_EMAIL_DOMAINS: 'sae-a.com',
      }).WEAVE_COOKIE_SECURE,
    ).toBe(true);
  });

  it('ADM-04 WEAVE_TRUST_PROXY: 기본 false, 홉 수 또는 IP·CIDR 목록만 받는다', () => {
    expect(loadConfig(base).WEAVE_TRUST_PROXY).toBe(false);
    expect(loadConfig({ ...base, WEAVE_TRUST_PROXY: '1' }).WEAVE_TRUST_PROXY).toBe(1);
    expect(
      loadConfig({ ...base, WEAVE_TRUST_PROXY: '10.0.0.0/8, 192.168.1.10,::1' }).WEAVE_TRUST_PROXY,
    ).toEqual(['10.0.0.0/8', '192.168.1.10', '::1']);
    expect(() => loadConfig({ ...base, WEAVE_TRUST_PROXY: 'true' })).toThrow(/WEAVE_TRUST_PROXY/);
    expect(() => loadConfig({ ...base, WEAVE_TRUST_PROXY: '10.0.0.0/40' })).toThrow(
      /WEAVE_TRUST_PROXY/,
    );
  });

  it('ADM-03 운영에서는 .env.example의 개발용 JWT 키로 기동하지 않는다', () => {
    expect(() =>
      loadConfig({ ...base, NODE_ENV: 'production', WEAVE_JWT_SECRET: DEV_JWT_SECRET }),
    ).toThrow(/WEAVE_JWT_SECRET/);
    expect(loadConfig({ ...base, WEAVE_JWT_SECRET: DEV_JWT_SECRET }).WEAVE_JWT_SECRET).toBe(
      DEV_JWT_SECRET,
    );
  });

  it('WS-03 초대 이메일 도메인: 개발 기본 sae-a.test, 쉼표 목록은 소문자로 정리, 운영에서 비어 있거나 형식이 틀리면 기동하지 않는다', () => {
    expect(loadConfig(base).WEAVE_INVITE_EMAIL_DOMAINS).toEqual(['sae-a.test']);
    expect(
      loadConfig({ ...base, WEAVE_INVITE_EMAIL_DOMAINS: ' Sae-A.com, sae-a.com ,sae-a.vn' })
        .WEAVE_INVITE_EMAIL_DOMAINS,
    ).toEqual(['sae-a.com', 'sae-a.vn']);
    const prod = {
      ...base,
      ...PROD_SECRETS,
      NODE_ENV: 'production',
      WEAVE_JWT_SECRET: 'p'.repeat(40),
    };
    expect(() => loadConfig(prod)).toThrow(/WEAVE_INVITE_EMAIL_DOMAINS/);
    expect(
      loadConfig({ ...prod, WEAVE_INVITE_EMAIL_DOMAINS: 'sae-a.com' }).WEAVE_INVITE_EMAIL_DOMAINS,
    ).toEqual(['sae-a.com']);
    expect(() => loadConfig({ ...base, WEAVE_INVITE_EMAIL_DOMAINS: 'not a domain' })).toThrow(
      /WEAVE_INVITE_EMAIL_DOMAINS/,
    );
  });

  it('WEAVE_EXTRA_WEB_ORIGINS는 쉼표 목록을 origin 배열로 읽고, 형식이 틀리면 거절한다', () => {
    expect(loadConfig(base).WEAVE_EXTRA_WEB_ORIGINS).toEqual([]);
    expect(
      loadConfig({ ...base, WEAVE_EXTRA_WEB_ORIGINS: 'https://a.example, https://b.example' })
        .WEAVE_EXTRA_WEB_ORIGINS,
    ).toEqual(['https://a.example', 'https://b.example']);
    expect(() => loadConfig({ ...base, WEAVE_EXTRA_WEB_ORIGINS: 'not a url' })).toThrow(
      /WEAVE_EXTRA_WEB_ORIGINS/,
    );
  });

  it('FILE-01 NOTI-04 NOTI-06 스토리지·VAPID·수신 거부 키는 개발 기본값이 있고, 운영에서 개발값이면 기동하지 않는다', () => {
    const dev = loadConfig(base);
    expect(dev).toMatchObject({ WEAVE_S3_BUCKET: 'weave-dev', WEAVE_PUSH_DRIVER: 'webpush' });
    expect(dev.WEAVE_PUBLIC_API_URL).toBe('http://localhost:4000/api/v1');
    const prod = {
      ...base,
      ...PROD_SECRETS,
      NODE_ENV: 'production',
      WEAVE_JWT_SECRET: 'p'.repeat(40),
      WEAVE_INVITE_EMAIL_DOMAINS: 'sae-a.com',
    };
    expect(() => loadConfig(prod)).not.toThrow();
    for (const k of [
      'WEAVE_S3_SECRET_KEY',
      'WEAVE_PUSH_VAPID_PRIVATE_KEY',
      'WEAVE_EMAIL_UNSUBSCRIBE_SECRET',
    ] as const) {
      const { [k]: _drop, ...without } = prod;
      expect(() => loadConfig(without)).toThrow(new RegExp(k));
    }
    expect(() => loadConfig({ ...prod, WEAVE_PUSH_DRIVER: 'memory' })).toThrow(/WEAVE_PUSH_DRIVER/);
    expect(() => loadConfig({ ...base, WEAVE_EMAIL_UNSUBSCRIBE_SECRET: 'short' })).toThrow(
      /WEAVE_EMAIL_UNSUBSCRIBE_SECRET/,
    );
  });

  it('ADM-04 운영에서 웹·API 주소가 https가 아니거나 Secure 쿠키를 끄면 기동하지 않는다', () => {
    const prod = {
      ...base,
      ...PROD_SECRETS,
      NODE_ENV: 'production',
      WEAVE_JWT_SECRET: 'p'.repeat(40),
      WEAVE_INVITE_EMAIL_DOMAINS: 'sae-a.com',
    };
    expect(() => loadConfig(prod)).not.toThrow();
    expect(() => loadConfig({ ...prod, WEAVE_WEB_ORIGIN: 'http://weave.sae-a.com' })).toThrow(
      /WEAVE_WEB_ORIGIN/,
    );
    expect(() =>
      loadConfig({ ...prod, WEAVE_PUBLIC_API_URL: 'http://weave.sae-a.com/api/v1' }),
    ).toThrow(/WEAVE_PUBLIC_API_URL/);
    expect(() => loadConfig({ ...prod, WEAVE_COOKIE_SECURE: 'false' })).toThrow(
      /WEAVE_COOKIE_SECURE/,
    );
    expect(() =>
      loadConfig({ ...prod, WEAVE_EXTRA_WEB_ORIGINS: 'https://x.cloudfront.net' }),
    ).toThrow(/WEAVE_EXTRA_WEB_ORIGINS/);
    // 개발에서는 http 로컬 주소를 쓴다
    expect(loadConfig(base).WEAVE_COOKIE_SECURE).toBe(false);
  });
});
