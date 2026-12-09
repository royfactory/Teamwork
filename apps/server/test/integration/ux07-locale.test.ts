import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  client,
  connectWs,
  login,
  resetWriteLimits,
  sleep,
  startHarness,
  type Harness,
  type Session,
} from './harness.js';

// UX-07 화면 언어를 계정(users.locale)에 저장해 기기 사이에 맞춘다.
//  - PATCH /me { locale: 'ko' | 'en' | null(브라우저 따르기) } → MeDto.locale, GET /me·로그인·refresh 응답에도
//  - 바뀌면 본인의 다른 기기에만 me.updated. 다른 사람에게는 locale이 가지 않는다(user.updated도 내지 않는다)

let h: Harness;
let alice: Session;
let bob: Session;
let wid: string;

const W = (p: string) => `/workspaces/${wid}${p}`;
const cursorOf = async (s: Session) => ({
  [wid]: (await s.api('GET', W('/bootstrap'))).body.eventSeq as number,
});

beforeAll(async () => {
  h = await startHarness();
  [alice, bob] = await Promise.all([login(h, 'alice'), login(h, 'bob')]);
  wid = ((await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>).find(
    (w) => w.slug === 'sae-a',
  )!.id;
});
afterAll(async () => h?.close());
beforeEach(async () => {
  if (h) await resetWriteLimits(h);
});

describe('UX-07 화면 언어 동기화', () => {
  it('UX-07 기본값은 ko이고, PATCH /me로 en·null(브라우저 따르기)로 바꾸면 GET /me·refresh 응답에 남는다', async () => {
    const s = await login(h, 'carol');
    expect((await s.api('GET', '/me')).body.locale).toBe('ko');

    const r = await s.api('PATCH', '/me', { locale: 'en' });
    expect(r.status).toBe(200);
    expect(r.body.locale).toBe('en');
    expect((await s.api('GET', '/me')).body.locale).toBe('en');

    // 다른 기기(새 로그인)·refresh 응답의 user(MeDto)에도 같은 값
    const other = await client(h)('POST', '/auth/login', {
      email: 'carol@sae-a.test',
      password: 'weave-dev-1234',
    });
    expect(other.body.user.locale).toBe('en');
    const refreshed = await client(h, undefined, s.refreshCookie)('POST', '/auth/refresh');
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.user.locale).toBe('en');

    const n = await s.api('PATCH', '/me', { locale: null });
    expect(n.body.locale).toBeNull();
    expect((await s.api('GET', '/me')).body.locale).toBeNull();

    // locale을 보내지 않은 프로필 편집은 locale을 건드리지 않는다
    await s.api('PATCH', '/me', { title: 'UX-07' });
    expect((await s.api('GET', '/me')).body.locale).toBeNull();
  });

  it('UX-07 ko·en·null 밖의 값은 400이고 DB도 CHECK로 막는다', async () => {
    for (const locale of ['ja', 'en-US', 'EN', 1]) {
      const r = await bob.api('PATCH', '/me', { locale });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('VALIDATION_FAILED');
    }
    await expect(
      h.conn.pool.query(`UPDATE users SET locale = 'ja' WHERE id = $1`, [bob.userId]),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('UX-07 locale을 바꾸면 본인의 다른 기기에만 me.updated, 다른 멤버는 받지 않는다(user.updated도 없음)', async () => {
    const bob2 = await login(h, 'bob');
    const [bobDevice, a] = await Promise.all([
      connectWs(h, bob2, await cursorOf(bob2)),
      connectWs(h, alice, await cursorOf(alice)),
    ]);
    // 지금 값과 다른 값으로 바꾼다
    const cur = (await bob.api('GET', '/me')).body.locale as string | null;
    const next = cur === 'en' ? 'ko' : 'en';
    expect((await bob.api('PATCH', '/me', { locale: next })).status).toBe(200);

    // 활성 멤버인 워크스페이스마다 하나씩 온다 (bob은 sae-a·weave-dev). 값은 모두 같다
    const f = await bobDevice.waitFor((x) => x.type === 'me.updated' && x.wid === wid);
    expect(f.data).toEqual({ locale: next });

    // 같은 값을 다시 보내면 이벤트를 내지 않는다
    await bob.api('PATCH', '/me', { locale: next });
    await sleep(400);
    const got = bobDevice.frames.filter((x) => x.type === 'me.updated');
    expect(got.filter((x) => x.wid === wid)).toHaveLength(1);
    const { rows: ws } = await h.conn.pool.query(
      `SELECT 1 FROM workspace_members WHERE user_id = $1 AND status = 'active'`,
      [bob.userId],
    );
    expect(got).toHaveLength(ws.length);
    for (const x of got) expect(x.data).toEqual({ locale: next });
    // locale만 바꾼 것은 다른 사람에게 알릴 변경이 아니다
    expect(bobDevice.frames.some((x) => x.type === 'user.updated')).toBe(false);
    expect(a.frames.some((x) => x.type === 'me.updated' || x.type === 'user.updated')).toBe(false);
    expect(JSON.stringify(a.frames)).not.toContain('"locale"');

    // 기록된 이벤트도 본인 audience다 (재연결 재전송도 같은 필터)
    const { rows } = await h.conn.pool.query<{ audience_kind: string; audience_id: string }>(
      `SELECT audience_kind, audience_id FROM events WHERE type = 'me.updated' AND workspace_id = $1`,
      [wid],
    );
    expect(rows.length).toBeGreaterThan(0);
    // me.updated는 언제나 본인 audience (앞 테스트의 carol 것도 포함)
    for (const r of rows) expect(r.audience_kind).toBe('user');
    expect(rows.some((r) => r.audience_id === bob.userId)).toBe(true);

    bobDevice.close();
    a.close();
  });

  it('UX-07 다른 사람에게 가는 DTO(bootstrap users, 관리자 멤버 목록, 빠른 전환, user.updated)에는 locale이 없다', async () => {
    await bob.api('PATCH', '/me', { locale: 'en' });
    const a = await connectWs(h, alice, await cursorOf(alice));
    // 프로필을 바꾸면 user.updated는 가지만 locale은 싣지 않는다
    await bob.api('PATCH', '/me', { title: `UX-07 ${Date.now()}`, locale: 'ko' });
    const upd = await a.waitFor((x) => x.type === 'user.updated' && x.data.user.id === bob.userId);
    expect(upd.data.user).not.toHaveProperty('locale');
    a.close();

    const boot = (await alice.api('GET', W('/bootstrap'))).body;
    expect(boot.users.find((u: { id: string }) => u.id === bob.userId)).toBeDefined();
    expect(JSON.stringify(boot.users)).not.toContain('"locale"');
    expect(boot.me).not.toHaveProperty('locale');

    const members = await alice.api('GET', W('/members?limit=50'));
    expect(members.status).toBe(200);
    expect(JSON.stringify(members.body)).not.toContain('"locale"');

    const qs = await alice.api('GET', W('/quick-switch?q=b'));
    expect(qs.status).toBe(200);
    expect(JSON.stringify(qs.body)).not.toContain('"locale"');
  });
});
