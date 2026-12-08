import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  client,
  login,
  PASSWORD,
  resetWriteLimits,
  startHarness,
  type Harness,
} from './harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => h?.close());
beforeEach(async () => {
  if (h) await resetWriteLimits(h);
});

const sessionIdOf = (cookie: string) => cookie.split('=')[1]!.split('.')[0]!;
/** 마지막 교체 시각을 sec초 전으로 돌린다 (유예 시간 경과 재현) */
const ageRotation = (cookie: string, sec: number) =>
  h.conn.pool.query(
    `UPDATE sessions SET rotated_at = now() - make_interval(secs => $2) WHERE id = $1`,
    [sessionIdOf(cookie), sec],
  );

describe('AUTH-02 더미 계정 로그인 / 로그아웃', () => {
  it('AUTH-02 시드 계정 이메일과 비밀번호로 로그인하면 Access 토큰과 내 정보를 받는다', async () => {
    const r = await client(h)('POST', '/auth/login', {
      email: 'alice@sae-a.test',
      password: PASSWORD,
    });
    expect(r.status).toBe(200);
    expect(r.body.accessToken).toMatch(/^ey/);
    expect(r.body.user).toMatchObject({ email: 'alice@sae-a.test', name: '김지은' });
    expect(new Date(r.body.accessTokenExpiresAt).getTime() - Date.now()).toBeGreaterThan(
      14 * 60_000,
    );
  });

  it('AUTH-02 Refresh 토큰은 본문이 아니라 HttpOnly 쿠키로만 준다', async () => {
    const r = await client(h)('POST', '/auth/login', {
      email: 'alice@sae-a.test',
      password: PASSWORD,
    });
    const header = String(r.headers['set-cookie']);
    expect(header).toMatch(/weave_rt=/);
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/Path=\/api\/v1\/auth/);
    expect(JSON.stringify(r.body)).not.toContain('weave_rt');
  });

  it('AUTH-02 이메일 대소문자와 앞뒤 공백은 구분하지 않는다', async () => {
    const r = await client(h)('POST', '/auth/login', {
      email: '  Bob@SAE-A.test ',
      password: PASSWORD,
    });
    expect(r.status).toBe(200);
  });

  it('AUTH-02 비밀번호가 틀렸을 때와 없는 이메일일 때 같은 오류를 돌려준다', async () => {
    const wrong = await client(h)('POST', '/auth/login', {
      email: 'carol@sae-a.test',
      password: 'nope',
    });
    const unknown = await client(h)('POST', '/auth/login', {
      email: 'nobody@sae-a.test',
      password: 'nope',
    });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('AUTH-02 같은 이메일로 5회 연속 실패하면 15분간 막히고, 맞는 비밀번호도 거절한다', async () => {
    const api = client(h);
    for (let i = 0; i < 5; i++)
      expect(
        (await api('POST', '/auth/login', { email: 'dave@sae-a.test', password: 'x' })).status,
      ).toBe(401);
    const locked = await api('POST', '/auth/login', {
      email: 'dave@sae-a.test',
      password: PASSWORD,
    });
    expect(locked.status).toBe(423);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(14 * 60);
  });

  it('AUTH-02 성공하면 실패 횟수가 초기화된다', async () => {
    const api = client(h);
    for (let i = 0; i < 4; i++)
      await api('POST', '/auth/login', { email: 'erin@sae-a.test', password: 'x' });
    expect(
      (await api('POST', '/auth/login', { email: 'erin@sae-a.test', password: PASSWORD })).status,
    ).toBe(200);
    for (let i = 0; i < 4; i++)
      await api('POST', '/auth/login', { email: 'erin@sae-a.test', password: 'x' });
    expect(
      (await api('POST', '/auth/login', { email: 'erin@sae-a.test', password: PASSWORD })).status,
    ).toBe(200);
  });

  it('토큰 없이 보호된 API를 부르면 401', async () => {
    expect((await client(h)('GET', '/me')).status).toBe(401);
    expect((await client(h, 'garbage')('GET', '/me')).status).toBe(401);
  });

  it('AUTH-02 Refresh 토큰은 쓸 때마다 새로 발급된다 (rotation)', async () => {
    const s = await login(h, 'frank');
    const r1 = await client(h, undefined, s.refreshCookie)('POST', '/auth/refresh');
    expect(r1.status).toBe(200);
    const next = r1.cookies.find((c) => c.name === 'weave_rt')!.value;
    expect(`weave_rt=${next}`).not.toBe(s.refreshCookie);
    expect((await client(h, r1.body.accessToken)('GET', '/me')).body.email).toBe(
      'frank@sae-a.test',
    );
  });

  it('AUTH-02 이미 교체된 Refresh 토큰을 유예 시간(30초) 뒤에 다시 쓰면(재사용) 세션 전체를 폐기한다', async () => {
    const s = await login(h, 'grace');
    const r1 = await client(h, undefined, s.refreshCookie)('POST', '/auth/refresh');
    expect(r1.status).toBe(200);
    await ageRotation(s.refreshCookie, 31);
    const replay = await client(h, undefined, s.refreshCookie)('POST', '/auth/refresh');
    expect(replay.status).toBe(401);
    // 정상적으로 교체된 새 토큰도 이제 못 쓴다
    const next = `weave_rt=${r1.cookies.find((c) => c.name === 'weave_rt')!.value}`;
    expect((await client(h, undefined, next)('POST', '/auth/refresh')).status).toBe(401);
    // 아직 유효기간이 남은 Access 토큰도 바로 막힌다
    expect((await s.api('GET', '/me')).status).toBe(401);
  });

  it('AUTH-02 로그아웃하면 현재 기기 세션만 끝나고 Access 토큰이 즉시 거절된다', async () => {
    const web = await login(h, 'henry');
    const other = await login(h, 'henry');
    expect((await web.api('POST', '/auth/logout')).status).toBe(204);
    expect((await web.api('GET', '/me')).status).toBe(401);
    expect((await client(h, undefined, web.refreshCookie)('POST', '/auth/refresh')).status).toBe(
      401,
    );
    expect((await other.api('GET', '/me')).status).toBe(200);
  });

  it('IP당 로그인 시도는 1분에 30회로 제한한다 (ADM-04)', async () => {
    const api = client(h);
    const statuses: number[] = [];
    for (let i = 0; i < 32; i++)
      statuses.push(
        (await api('POST', '/auth/login', { email: `x${i}@sae-a.test`, password: 'x' })).status,
      );
    expect(statuses).toContain(429);
    await h.conn.redis.del('rl:login-ip:127.0.0.1');
  });
});

describe('AUTH-05 세션 관리', () => {
  it('AUTH-05 로그인된 기기 목록에서 현재 기기를 표시한다', async () => {
    const a = await login(h, 'iris');
    await login(h, 'iris');
    const r = await a.api('GET', '/me/sessions');
    expect(r.status).toBe(200);
    expect(r.body.length).toBeGreaterThanOrEqual(2);
    expect(r.body.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
  });

  it('AUTH-05 개별 기기를 로그아웃할 수 있고, 다른 사람의 세션은 건드릴 수 없다', async () => {
    const a = await login(h, 'jack');
    const b = await login(h, 'jack');
    const other = await login(h, 'kate');
    const list = (await a.api('GET', '/me/sessions')).body as Array<{
      id: string;
      current: boolean;
    }>;
    const bId = list.find((s) => !s.current)!.id;
    expect((await other.api('DELETE', `/me/sessions/${bId}`)).status).toBe(404);
    expect((await a.api('DELETE', `/me/sessions/${bId}`)).status).toBe(204);
    expect((await b.api('GET', '/me')).status).toBe(401);
    expect((await a.api('GET', '/me')).status).toBe(200);
  });

  it('AUTH-05 다른 모든 기기에서 로그아웃', async () => {
    const a = await login(h, 'leo');
    const b = await login(h, 'leo');
    const c = await login(h, 'leo');
    const r = await a.api('POST', '/me/sessions/revoke-others');
    expect(r.body.revoked).toBeGreaterThanOrEqual(2);
    expect((await b.api('GET', '/me')).status).toBe(401);
    expect((await c.api('GET', '/me')).status).toBe(401);
    expect((await a.api('GET', '/me')).status).toBe(200);
  });
});

describe('AUTH-06 프로필 편집', () => {
  it('AUTH-06 이름·표시 이름·직함·시간대를 편집한다', async () => {
    const s = await login(h, 'mia');
    const r = await s.api('PATCH', '/me', {
      displayName: '지아',
      title: '마케팅 리드',
      timezone: 'Asia/Ho_Chi_Minh',
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      displayName: '지아',
      title: '마케팅 리드',
      timezone: 'Asia/Ho_Chi_Minh',
    });
    expect((await s.api('GET', '/me')).body.title).toBe('마케팅 리드');
  });

  it('AUTH-06 null을 보내면 값을 지운다', async () => {
    const s = await login(h, 'mia');
    expect((await s.api('PATCH', '/me', { title: null })).body.title).toBeNull();
  });

  it('AUTH-06 알 수 없는 시간대와 길이 초과는 거절한다', async () => {
    const s = await login(h, 'mia');
    expect((await s.api('PATCH', '/me', { timezone: 'Mars/Olympus' })).status).toBe(400);
    expect((await s.api('PATCH', '/me', { name: '가'.repeat(81) })).status).toBe(400);
    expect((await s.api('PATCH', '/me', { name: '   ' })).status).toBe(400);
  });
});

describe('AUTH-06 시간대 기본값', () => {
  const loginWithTz = (handle: string, timezone: string) =>
    client(h)('POST', '/auth/login', {
      email: `${handle}@sae-a.test`,
      password: PASSWORD,
      timezone,
    });

  it('AUTH-06 시간대 기본값은 로그인할 때 보낸 브라우저 시간대다', async () => {
    const r = await loginWithTz('noah', 'Europe/Paris');
    expect(r.status).toBe(200);
    expect(r.body.user.timezone).toBe('Europe/Paris');
    const s = await login(h, 'noah');
    expect((await s.api('GET', '/me')).body.timezone).toBe('Europe/Paris');
  });

  it('AUTH-06 알 수 없는 브라우저 시간대는 무시하고 로그인은 성공한다', async () => {
    await loginWithTz('olivia', 'Asia/Jakarta');
    const r = await loginWithTz('olivia', 'Mars/Olympus');
    expect(r.status).toBe(200);
    expect(r.body.user.timezone).toBe('Asia/Jakarta');
  });

  it('AUTH-06 직접 고른 시간대는 이후 로그인 때 브라우저 시간대로 덮어쓰지 않는다', async () => {
    const s = await login(h, 'paul');
    expect((await s.api('PATCH', '/me', { timezone: 'Asia/Ho_Chi_Minh' })).status).toBe(200);
    const r = await loginWithTz('paul', 'America/New_York');
    expect(r.status).toBe(200);
    expect(r.body.user.timezone).toBe('Asia/Ho_Chi_Minh');
    const { rows } = await h.conn.pool.query(
      `SELECT preferences->>'timezoneManual' AS manual FROM users WHERE email = 'paul@sae-a.test'`,
    );
    expect(rows[0].manual).toBe('true');
  });

  it('AUTH-06 시간대 외의 프로필만 바꾸면 자동 시간대는 계속 따라간다', async () => {
    const s = await login(h, 'quinn');
    await s.api('PATCH', '/me', { title: '디자인 총괄' });
    expect((await loginWithTz('quinn', 'Asia/Tokyo')).body.user.timezone).toBe('Asia/Tokyo');
  });
});

describe('AUTH-02 로그인 잠금 · 계정 열거 방지 (보안 검토)', () => {
  const inject = (payload: object, headers: Record<string, string> = {}) =>
    h.app.getHttpAdapter().getInstance().inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload,
      headers,
    });
  beforeEach(async () => {
    await h.conn.redis.del('rl:login-ip:127.0.0.1');
  });

  it('AUTH-02 동시에 25번 보내도 비밀번호는 5번까지만 확인하고, 그 뒤에는 맞는 비밀번호도 15분간 거절된다', async () => {
    const res = await Promise.all(
      Array.from({ length: 25 }, (_, i) => inject({ email: 'tom@sae-a.test', password: `w${i}` })),
    );
    const codes = res.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 401)).toHaveLength(5);
    expect(codes.filter((c) => c === 423)).toHaveLength(20);
    const r = await inject({ email: 'tom@sae-a.test', password: PASSWORD });
    expect(r.statusCode).toBe(423);
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(14 * 60);
  });

  it('AUTH-02 없는 이메일도 같은 규칙으로 잠기고, 잠금 응답은 계정 유무와 무관하게 같다', async () => {
    const probe = async (email: string) => {
      const out: Array<{ status: number; body: string; retry: unknown }> = [];
      for (let i = 0; i < 6; i++) {
        const r = await inject({ email, password: 'nope' });
        out.push({ status: r.statusCode, body: r.body, retry: r.headers['retry-after'] });
      }
      return out;
    };
    const existing = await probe('uma@sae-a.test');
    const ghost = await probe('ghost-person@sae-a.test');
    expect(existing.map((x) => x.status)).toEqual([401, 401, 401, 401, 401, 423]);
    expect(ghost.map((x) => x.status)).toEqual(existing.map((x) => x.status));
    expect(ghost.map((x) => x.body)).toEqual(existing.map((x) => x.body));
    expect(Number(ghost[5]!.retry)).toBeGreaterThan(14 * 60);
  });

  it('ADM-04 X-Forwarded-For를 바꿔 보내도 IP당 로그인 한도를 우회할 수 없다 (WEAVE_TRUST_PROXY 기본 false)', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 32; i++)
      statuses.push(
        (
          await inject(
            { email: `xff${i}@sae-a.test`, password: 'x' },
            { 'x-forwarded-for': `10.0.0.${i}` },
          )
        ).statusCode,
      );
    expect(statuses).toContain(429);
    await h.conn.redis.del('rl:login-ip:127.0.0.1');
  });
});

describe('AUTH-02 여러 탭 동시 갱신', () => {
  it('AUTH-02 같은 Refresh 토큰으로 거의 동시에 갱신해도 세션이 폐기되지 않는다', async () => {
    const s = await login(h, 'victor');
    const [a, b] = await Promise.all([
      client(h, undefined, s.refreshCookie)('POST', '/auth/refresh'),
      client(h, undefined, s.refreshCookie)('POST', '/auth/refresh'),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    // 이긴 쪽만 새 쿠키를 받고, 진 쪽은 쿠키를 건드리지 않는다(지우지도 않는다)
    const withCookie = [a, b].filter((r) => r.cookies.some((c) => c.name === 'weave_rt'));
    expect(withCookie).toHaveLength(1);
    expect(withCookie[0]!.cookies.find((c) => c.name === 'weave_rt')!.value).not.toBe('');
    for (const r of [a, b])
      expect((await client(h, r.body.accessToken)('GET', '/me')).status).toBe(200);
    // 새 쿠키로 계속 갱신할 수 있다
    const next = `weave_rt=${withCookie[0]!.cookies.find((c) => c.name === 'weave_rt')!.value}`;
    expect((await client(h, undefined, next)('POST', '/auth/refresh')).status).toBe(200);
  });

  it('AUTH-02 교체 직후 30초 안에 직전 토큰이 오면 Access만 새로 주고 쿠키는 그대로 둔다', async () => {
    const s = await login(h, 'wendy');
    const r1 = await client(h, undefined, s.refreshCookie)('POST', '/auth/refresh');
    const late = await client(h, undefined, s.refreshCookie)('POST', '/auth/refresh');
    expect(late.status).toBe(200);
    expect(late.cookies.some((c) => c.name === 'weave_rt')).toBe(false);
    const current = `weave_rt=${r1.cookies.find((c) => c.name === 'weave_rt')!.value}`;
    expect((await client(h, undefined, current)('POST', '/auth/refresh')).status).toBe(200);
    // 두 번 전 토큰(직전이 아님)은 유예와 무관하게 재사용으로 폐기한다
    expect((await client(h, undefined, s.refreshCookie)('POST', '/auth/refresh')).status).toBe(401);
    expect((await s.api('GET', '/me')).status).toBe(401);
  });
});

describe('ADM-04 쓰기 경로 한도 · 보안 헤더 (보안 검토)', () => {
  it('ADM-04 실시간 티켓 발급과 프로필 편집은 사용자별로 제한한다', async () => {
    const s = await login(h, 'xavier');
    const tickets = [];
    for (let i = 0; i < 31; i++) tickets.push((await s.api('POST', '/realtime/ticket')).status);
    expect(tickets.slice(0, 30).every((x) => x === 200)).toBe(true);
    expect(tickets[30]).toBe(429);
    const edits = [];
    for (let i = 0; i < 21; i++)
      edits.push((await s.api('PATCH', '/me', { title: `t${i}` })).status);
    expect(edits[20]).toBe(429);
  });

  it('ADM-04 API 응답에 보안 헤더가 붙는다', async () => {
    const r = await client(h)('GET', '/health');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(String(r.headers['content-security-policy'])).toContain("default-src 'none'");
    expect(r.headers['x-frame-options']).toBeDefined();
  });
});
