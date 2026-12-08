// QA: M1 인수 조건 중 기존 통합 테스트에 빠져 있던 항목 (AUTH-02 토큰 수명, CH-03 정렬, CH-07 사람 추가)
import { decodeJwt, SignJWT } from 'jose';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  client,
  doc,
  login,
  resetWriteLimits,
  startHarness,
  type Harness,
  type Session,
} from './harness.js';

let h: Harness;
let alice: Session;
let bob: Session;
let carol: Session;
let wid: string;

beforeAll(async () => {
  h = await startHarness();
  [alice, bob, carol] = await Promise.all([login(h, 'alice'), login(h, 'bob'), login(h, 'carol')]);
  const ws = (await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>;
  wid = ws.find((w) => w.slug === 'sae-a')!.id;
});
afterAll(async () => h?.close());
beforeEach(async () => {
  if (h) await resetWriteLimits(h);
});

const W = (path: string) => `/workspaces/${wid}${path}`;
const sessionIdOf = (cookie: string) => cookie.split('=')[1]!.split('.')[0]!;
const ids = async (handles: string[]) => {
  const users = (await alice.api('GET', W('/bootstrap'))).body.users as Array<{
    id: string;
    email: string;
  }>;
  return handles.map((x) => users.find((u) => u.email === `${x}@sae-a.test`)!.id);
};

describe('AUTH-02 토큰 수명', () => {
  it('AUTH-02 Access 토큰은 15분 동안 유효하다 (exp - iat = 900초, 응답의 만료 시각도 15분 뒤)', async () => {
    const r = await client(h)('POST', '/auth/login', {
      email: 'dave@sae-a.test',
      password: 'weave-dev-1234',
    });
    const claims = decodeJwt(r.body.accessToken);
    expect(claims.exp! - claims.iat!).toBe(15 * 60);
    const left = new Date(r.body.accessTokenExpiresAt).getTime() - Date.now();
    expect(left).toBeGreaterThan(14 * 60_000);
    expect(left).toBeLessThanOrEqual(15 * 60_000);
  });

  it('AUTH-02 만료된(15분이 지난) Access 토큰은 401로 거절한다', async () => {
    const s = await login(h, 'erin');
    const claims = decodeJwt(s.token);
    // 같은 키로 16분 전에 발급된 토큰을 만든다 (세션은 살아 있음)
    const past = Math.floor(Date.now() / 1000) - 16 * 60;
    const expired = await new SignJWT({ sid: claims.sid })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(claims.sub!)
      .setIssuer(claims.iss!)
      .setIssuedAt(past)
      .setExpirationTime(past + 15 * 60)
      .sign(new TextEncoder().encode(h.config.WEAVE_JWT_SECRET));
    expect((await client(h, expired)('GET', '/me')).status).toBe(401);
    expect((await s.api('GET', '/me')).status).toBe(200);
  });

  it('AUTH-02 Refresh 토큰은 30일 동안 유효하다 (쿠키 Max-Age, 세션 만료 시각)', async () => {
    const r = await client(h)('POST', '/auth/login', {
      email: 'frank@sae-a.test',
      password: 'weave-dev-1234',
    });
    const header = String(r.headers['set-cookie']);
    expect(header).toMatch(/Max-Age=2592000/);
    const rt = r.cookies.find((c) => c.name === 'weave_rt')!.value;
    const row = await h.conn.pool.query<{ expires_at: Date }>(
      'SELECT expires_at FROM sessions WHERE id = $1',
      [rt.split('.')[0]],
    );
    const days = (row.rows[0]!.expires_at.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.99);
    expect(days).toBeLessThanOrEqual(30);
  });

  it('AUTH-02 30일이 지난 Refresh 토큰으로는 갱신할 수 없다', async () => {
    const s = await login(h, 'grace');
    await h.conn.pool.query(
      `UPDATE sessions SET expires_at = now() - interval '1 second' WHERE id = $1`,
      [sessionIdOf(s.refreshCookie)],
    );
    expect((await client(h, undefined, s.refreshCookie)('POST', '/auth/refresh')).status).toBe(401);
  });

  it('AUTH-02 갱신하면 Refresh 토큰이 바뀌고(rotation) 새 Access 토큰도 15분짜리다', async () => {
    const s = await login(h, 'henry');
    const r = await client(h, undefined, s.refreshCookie)('POST', '/auth/refresh');
    expect(r.status).toBe(200);
    const next = r.cookies.find((c) => c.name === 'weave_rt')!.value;
    expect(`weave_rt=${next}`).not.toBe(s.refreshCookie);
    const claims = decodeJwt(r.body.accessToken);
    expect(claims.exp! - claims.iat!).toBe(15 * 60);
  });
});

describe('CH-03 채널 브라우저 정렬', () => {
  it('CH-03 sort=name은 이름 오름차순, sort=members는 멤버 수 내림차순, sort=recent는 최근 생성순', async () => {
    const [dave, erin] = await ids(['dave', 'erin']);
    const mk = async (name: string, memberIds: string[]) =>
      (await alice.api('POST', W('/channels'), { name, type: 'public', memberIds })).body;
    const a = await mk('qa-sort-aaa', [dave!, erin!]);
    const b = await mk('qa-sort-bbb', []);
    const list = async (sort: string) =>
      (await carol.api('GET', W(`/channels?sort=${sort}`))).body as Array<{
        id: string;
        name: string;
        memberCount: number;
      }>;
    const byName = await list('name');
    const names = byName.map((c) => c.name);
    expect(names.indexOf('qa-sort-aaa')).toBeLessThan(names.indexOf('qa-sort-bbb'));
    const sorted = await h.conn.pool.query<{ name: string }>(
      `SELECT name FROM unnest($1::text[]) AS name ORDER BY name`,
      [names],
    );
    expect(names).toEqual(sorted.rows.map((r) => r.name)); // DB 정렬 규칙(collation) 기준 오름차순

    const byMembers = await list('members');
    expect(byMembers[0]!.name).toBe('general');
    for (let i = 1; i < byMembers.length; i++)
      expect(byMembers[i - 1]!.memberCount).toBeGreaterThanOrEqual(byMembers[i]!.memberCount);

    const byRecent = await list('recent');
    expect(byRecent.slice(0, 2).map((c) => c.id)).toEqual([b.id, a.id]);

    expect((await carol.api('GET', W('/channels?sort=bogus'))).status).toBe(400);
  });
});

describe('CH-07 그룹 DM 사람 추가', () => {
  it('CH-07 기존 구성에 사람을 더하면 새 그룹 DM이 생기고, 기존 대화 기록은 옮겨지지 않는다', async () => {
    // 시드에 없는 구성 (kate·leo → + mia)
    const [b, c, d] = await ids(['kate', 'leo', 'mia']);
    const g1 = (await alice.api('POST', W('/conversations/dm'), { userIds: [b, c] })).body;
    await h.conn.redis.del(`rl:msg:${alice.userId}`);
    const sent = await alice.api('POST', W(`/channels/${g1.id}/messages`), {
      clientMsgId: uuidv7(),
      contentJson: doc('기존 그룹 기록'),
    });
    expect(sent.status).toBe(201);
    const g2 = (await alice.api('POST', W('/conversations/dm'), { userIds: [b, c, d] })).body;
    expect(g2.type).toBe('group_dm');
    expect(g2.id).not.toBe(g1.id);
    expect([...g2.dmUserIds].sort()).toEqual([alice.userId, b, c, d].sort());
    const msgs = (await alice.api('GET', W(`/channels/${g2.id}/messages`))).body.messages as Array<{
      kind: string;
      contentText: string;
    }>;
    expect(msgs.filter((m) => m.kind === 'user')).toEqual([]);
    // 기존 그룹 DM은 그대로 남는다
    const old = (await alice.api('GET', W(`/channels/${g1.id}/messages`))).body.messages;
    expect(old.map((m: { contentText: string }) => m.contentText)).toContain('기존 그룹 기록');
    // 새로 추가된 사람은 기존 그룹 DM을 볼 수 없다
    const mia = await login(h, 'mia');
    expect((await mia.api('GET', W(`/channels/${g1.id}/messages`))).status).toBe(404);
  });

  it('CH-07 그룹 DM은 나를 포함해 9명까지 (10명이면 400)', async () => {
    const eight = await ids(['bob', 'carol', 'dave', 'erin', 'frank', 'grace', 'henry', 'iris']);
    const ok = await alice.api('POST', W('/conversations/dm'), { userIds: eight });
    expect(ok.status).toBeLessThan(300);
    expect(ok.body.dmUserIds).toHaveLength(9);
    const nine = [...eight, ...(await ids(['jack']))];
    expect((await alice.api('POST', W('/conversations/dm'), { userIds: nine })).status).toBe(400);
  });
});

describe('MSG-11 메시지 링크', () => {
  it('MSG-11 GET /messages/:id 는 멤버에게 메시지를 주고, 비공개 채널 비멤버에게는 404', async () => {
    const [b] = await ids(['bob']);
    const c = (
      await alice.api('POST', W('/channels'), {
        name: `qa-link-${Date.now().toString(36)}`,
        type: 'private',
        memberIds: [b],
      })
    ).body;
    await h.conn.redis.del(`rl:msg:${alice.userId}`);
    const m = (
      await alice.api('POST', W(`/channels/${c.id}/messages`), {
        clientMsgId: uuidv7(),
        contentJson: doc('링크 대상'),
      })
    ).body;
    const got = await bob.api('GET', W(`/messages/${m.id}`));
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ id: m.id, channelId: c.id, seq: m.seq });
    const denied = await carol.api('GET', W(`/messages/${m.id}`));
    expect(denied.status).toBe(404);
    expect(JSON.stringify(denied.body)).not.toContain('링크 대상');
  });
});
