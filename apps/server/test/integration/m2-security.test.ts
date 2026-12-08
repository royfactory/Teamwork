import { pino } from 'pino';
import { uuidv7 } from 'uuidv7';
import WebSocket from 'ws';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LIMITS } from '@weave/shared';
import { createApiApp } from '../../src/roles/api.js';
import { MAX_CONNECTIONS_PER_USER } from '../../src/realtime/gateway/gateway.js';
import {
  connectWs,
  doc,
  login,
  ORIGIN,
  resetWriteLimits,
  sleep,
  startHarness,
  waitForJobs,
  type Harness,
  type Session,
} from './harness.js';

// M2 보안 검토 회귀 테스트 (2026-12-08)

let h: Harness;
let alice: Session; // sae-a 소유자, weave-dev 소유자
let bob: Session;
let carol: Session;
let dan: Session;
let wid: string;
let devWid: string;

beforeAll(async () => {
  h = await startHarness();
  [alice, bob, carol, dan] = await Promise.all([
    login(h, 'alice'),
    login(h, 'bob'),
    login(h, 'carol'),
    login(h, 'dan'),
  ]);
  const ws = (await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>;
  wid = ws.find((w) => w.slug === 'sae-a')!.id;
  devWid = ws.find((w) => w.slug === 'weave-dev')!.id;
});
afterAll(async () => h?.close());
beforeEach(async () => {
  if (!h) return;
  await resetWriteLimits(h);
  const keys = await h.conn.redis.keys('rl:*');
  if (keys.length) await h.conn.redis.del(...keys);
});

const W = (p: string) => `/workspaces/${wid}${p}`;
const D = (p: string) => `/workspaces/${devWid}${p}`;
const docOf = (...inline: unknown[]) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: inline }],
});
const channelMention = { type: 'mention', attrs: { kind: 'channel' } };
async function channel(
  s: Session,
  name: string,
  type: 'public' | 'private',
  members: Session[] = [],
) {
  const r = await s.api('POST', W('/channels'), {
    name,
    type,
    memberIds: members.map((m) => m.userId),
  });
  if (r.status !== 201) throw new Error(`channel ${r.status}`);
  return r.body as { id: string };
}
const post = (s: Session, cid: string, contentJson: unknown) =>
  s.api('POST', W(`/channels/${cid}/messages`), { clientMsgId: uuidv7(), contentJson });

describe('WS-03 로그 위생', () => {
  it('WS-03 초대 확인·수락 요청 로그에 토큰이 남지 않는다', async () => {
    const lines: string[] = [];
    const logger = pino({ level: 'info' }, { write: (s: string) => void lines.push(s) });
    const app = await createApiApp({
      config: h.config,
      connections: h.conn,
      version: 't',
      logger,
    } as never);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    try {
      const link = (await alice.api('POST', D('/invite-links'), { expiresIn: '1d', maxUses: null }))
        .body;
      for (const url of [`/api/v1/invites/${link.token}`, `/api/v1/invites/${link.token}/accept`])
        await app
          .getHttpAdapter()
          .getInstance()
          .inject({
            method: url.endsWith('accept') ? 'POST' : 'GET',
            url,
            headers: { authorization: `Bearer ${dan.token}` },
          });
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.filter((l) => l.includes(link.token))).toEqual([]);
      expect(lines.some((l) => l.includes('/api/v1/invites/[redacted]'))).toBe(true);
    } finally {
      await app.close();
    }
  });
});

describe('MSG-03 MSG-05 멘션 알림 남용', () => {
  it('MSG-05 편집으로 @channel을 뺐다 넣었다 해도 멤버마다 한 번만 알린다', async () => {
    const c = await channel(alice, 'sec-toggle', 'public', [bob, carol, dan]);
    const m = (await post(alice, c.id, docOf({ type: 'text', text: 'hi ' }, channelMention))).body;
    for (let i = 0; i < 3; i++) {
      await h.conn.redis.del(`rl:msg-edit:${alice.userId}`, `rl:mention-broadcast:${alice.userId}`);
      await alice.api('PATCH', W(`/messages/${m.id}`), { contentJson: doc('hi') });
      await alice.api('PATCH', W(`/messages/${m.id}`), {
        contentJson: docOf({ type: 'text', text: 'hi ' }, channelMention),
      });
    }
    await waitForJobs(h);
    const { rows } = await h.conn.pool.query(
      'SELECT user_id, count(*)::int AS n FROM activities WHERE message_id = $1 GROUP BY user_id',
      [m.id],
    );
    expect(rows.map((r) => r.n)).toEqual([1, 1, 1]);
    const mm = await h.conn.pool.query(
      'SELECT kind, notified_at, removed_at FROM message_mentions WHERE message_id = $1',
      [m.id],
    );
    expect(mm.rows).toHaveLength(1);
    expect(mm.rows[0]).toMatchObject({ kind: 'channel', removed_at: null });
    expect(mm.rows[0].notified_at).not.toBeNull();
  });

  it('MSG-05 편집에서 사람 멘션을 뺐다 다시 넣어도 다시 알리지 않고, 처음 들어온 사람만 알린다', async () => {
    const c = await channel(alice, 'sec-user-toggle', 'public', [bob, carol]);
    const at = (u: Session) => ({ type: 'mention', attrs: { kind: 'user', userId: u.userId } });
    const m = (await post(alice, c.id, docOf(at(bob)))).body;
    await alice.api('PATCH', W(`/messages/${m.id}`), { contentJson: doc('없음') });
    await alice.api('PATCH', W(`/messages/${m.id}`), { contentJson: docOf(at(bob), at(carol)) });
    await waitForJobs(h);
    const { rows } = await h.conn.pool.query(
      'SELECT user_id FROM activities WHERE message_id = $1 ORDER BY user_id',
      [m.id],
    );
    expect(rows.map((r) => r.user_id).sort()).toEqual([bob.userId, carol.userId].sort());
  });

  it('MSG-03 ADM-04 @channel·@here가 든 전송·편집은 사용자별로 분당 5번까지', async () => {
    const c = await channel(alice, 'sec-broadcast', 'public', [bob]);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      await h.conn.redis.del(`rl:msg:${alice.userId}`);
      statuses.push(
        (
          await post(
            alice,
            c.id,
            docOf({ type: 'mention', attrs: { kind: i % 2 ? 'here' : 'channel' } }),
          )
        ).status,
      );
    }
    expect(statuses.slice(0, 5)).toEqual([201, 201, 201, 201, 201]);
    expect(statuses[5]).toBe(429);
    await h.conn.redis.del(`rl:msg:${alice.userId}`);
    expect((await post(alice, c.id, doc('멘션 없는 메시지는 그대로'))).status).toBe(201);
  });
});

describe('MSG-03 MSG-04 멘션 대상 검증', () => {
  it('MSG-03 없는 사용자·다른 워크스페이스 사람 멘션은 500이 아니라 저장만 하고(멘션·알림 없음) label을 지운다', async () => {
    const c = await channel(bob, 'sec-ghost', 'public', [carol]);
    const outsider = await login(h, 'zack'); // weave-dev에 없음
    const r = await bob.api(
      'POST',
      `/workspaces/${devWid}/channels/${(await bob.api('GET', D('/bootstrap'))).body.channels.find((x: { isGeneral: boolean }) => x.isGeneral).id}/messages`,
      {
        clientMsgId: uuidv7(),
        contentJson: docOf(
          { type: 'mention', attrs: { kind: 'user', userId: uuidv7(), label: '대표이사' } },
          { type: 'mention', attrs: { kind: 'user', userId: outsider.userId, label: '대표이사' } },
        ),
      },
    );
    expect(r.status).toBe(201);
    const nodes = r.body.contentJson.content[0].content;
    expect(nodes.every((n: { attrs: { label?: string } }) => n.attrs.label === undefined)).toBe(
      true,
    );
    expect(r.body.contentText).not.toContain('대표이사');
    const { rows } = await h.conn.pool.query(
      'SELECT 1 FROM message_mentions WHERE message_id = $1',
      [r.body.id],
    );
    expect(rows).toHaveLength(0);
    void c;
  });

  it('MSG-03 클라이언트가 보낸 label은 믿지 않고 지금 이름으로 바꾼다', async () => {
    const c = await channel(bob, 'sec-label', 'public', [carol]);
    const me = (await carol.api('GET', '/me')).body;
    const r = await post(
      bob,
      c.id,
      docOf({ type: 'mention', attrs: { kind: 'user', userId: carol.userId, label: '관리자' } }),
    );
    expect(r.body.contentJson.content[0].content[0].attrs.label).toBe(me.displayName ?? me.name);
    expect(r.body.contentText).toBe(`@${me.displayName ?? me.name}`);
  });

  it('MSG-04 비공개 채널 링크의 label은 저장하지 않는다 (공개 채널은 지금 이름)', async () => {
    const priv = await channel(alice, 'sec-secret-room', 'private');
    const pub = await channel(alice, 'sec-public-room', 'public');
    const c = await channel(alice, 'sec-links', 'public', [bob]);
    const r = await post(
      alice,
      c.id,
      docOf(
        { type: 'channelLink', attrs: { channelId: priv.id, label: 'sec-secret-room' } },
        { type: 'channelLink', attrs: { channelId: pub.id, label: '가짜 이름' } },
      ),
    );
    const [p, q] = r.body.contentJson.content[0].content;
    expect(p.attrs).toEqual({ channelId: priv.id });
    expect(q.attrs).toEqual({ channelId: pub.id, label: 'sec-public-room' });
    expect(JSON.stringify(r.body)).not.toContain('sec-secret-room');
  });

  it(`MSG-03 한 메시지에서 사람은 ${LIMITS.mentionTargetsMax}명까지 멘션할 수 있다`, async () => {
    const c = await channel(alice, 'sec-many', 'public');
    const many = Array.from({ length: LIMITS.mentionTargetsMax + 1 }, () => ({
      type: 'mention',
      attrs: { kind: 'user', userId: uuidv7() },
    }));
    expect((await post(alice, c.id, docOf(...many))).status).toBe(400);
    expect(
      (await post(alice, c.id, docOf(...many.slice(0, LIMITS.mentionTargetsMax)))).status,
    ).toBe(201);
  });
});

describe('WS-03 초대 메일 남용', () => {
  it('WS-03 허용 도메인(WEAVE_INVITE_EMAIL_DOMAINS) 밖의 주소가 하나라도 있으면 400이고 아무 메일도 보내지 않는다', async () => {
    const before = h.mail.sent.length;
    const r = await alice.api('POST', D('/invites'), {
      emails: ['ok1@sae-a.test', 'victim@gmail.com', 'x@evil.sae-a.test'],
    });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('INVITE_EMAIL_DOMAIN_NOT_ALLOWED');
    expect(r.body.error.details.emails).toEqual(['victim@gmail.com', 'x@evil.sae-a.test']);
    await waitForJobs(h);
    expect(h.mail.sent.length).toBe(before);
  });

  it('WS-03 워크스페이스에 허용 도메인(WS-04)이 있으면 전역 목록 안에서 더 좁힌다', async () => {
    const saved = (
      await h.conn.pool.query(
        'SELECT domain FROM workspace_allowed_domains WHERE workspace_id = $1',
        [devWid],
      )
    ).rows;
    await h.conn.pool.query('DELETE FROM workspace_allowed_domains WHERE workspace_id = $1', [
      devWid,
    ]);
    await h.conn.pool.query(
      `INSERT INTO workspace_allowed_domains (workspace_id, domain, created_by) VALUES ($1, 'other.test', $2)`,
      [devWid, alice.userId],
    );
    try {
      // 워크스페이스 목록(other.test)과 전역 목록(sae-a.test)의 교집합이 없으므로 아무 주소도 초대할 수 없다
      const r = await alice.api('POST', D('/invites'), { emails: ['ok2@sae-a.test'] });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('INVITE_EMAIL_DOMAIN_NOT_ALLOWED');
      // 워크스페이스 목록으로 전역 목록 밖을 넓힐 수도 없다
      expect((await alice.api('POST', D('/invites'), { emails: ['a@other.test'] })).status).toBe(
        400,
      );
    } finally {
      await h.conn.pool.query('DELETE FROM workspace_allowed_domains WHERE workspace_id = $1', [
        devWid,
      ]);
      for (const { domain } of saved)
        await h.conn.pool.query(
          'INSERT INTO workspace_allowed_domains (workspace_id, domain, created_by) VALUES ($1, $2, $3)',
          [devWid, domain, alice.userId],
        );
    }
    // 원래대로(sae-a.test 포함)면 다시 초대할 수 있다
    expect((await alice.api('POST', D('/invites'), { emails: ['ok2@sae-a.test'] })).status).toBe(
      200,
    );
  });

  it('WS-03 같은 주소는 10분 안에 다시 보내지 않고 기존 초대를 그대로 돌려준다', async () => {
    const first = (await alice.api('POST', D('/invites'), { emails: ['again@sae-a.test'] })).body;
    await waitForJobs(h);
    const sent = h.mail.sent.filter((m) => m.to === 'again@sae-a.test').length;
    const second = (await alice.api('POST', D('/invites'), { emails: ['again@sae-a.test'] })).body;
    await waitForJobs(h);
    expect(second.invites.map((i: { id: string }) => i.id)).toEqual(
      first.invites.map((i: { id: string }) => i.id),
    );
    expect(h.mail.sent.filter((m) => m.to === 'again@sae-a.test').length).toBe(sent);
    const { rows } = await h.conn.pool.query(
      'SELECT count(*)::int AS n FROM workspace_invites WHERE email = $1',
      ['again@sae-a.test'],
    );
    expect(rows[0].n).toBe(1);
  });

  it('WS-03 워크스페이스당 시간당 수신자는 200명까지', async () => {
    await h.conn.redis.set(`rl:invite-ws:${devWid}`, '199', 'EX', 3600);
    const r = await alice.api('POST', D('/invites'), {
      emails: ['n1@sae-a.test', 'n2@sae-a.test'],
    });
    expect(r.status).toBe(429);
    expect(r.headers['retry-after']).toBeDefined();
  });

  it('WS-03 메일 제목·본문의 워크스페이스 이름은 길이를 자르고 링크로 인식되지 않게 바꾼다', async () => {
    const w = (
      await carol.api('POST', '/workspaces', {
        name: '[보안팀] 재인증 https://evil.example',
        slug: `phish-${Date.now() % 100000}`,
      })
    ).body;
    await carol.api('POST', `/workspaces/${w.workspace.id}/invites`, {
      emails: ['target@sae-a.test'],
    });
    await waitForJobs(h);
    const m = [...h.mail.sent].reverse().find((x) => x.to === 'target@sae-a.test')!;
    expect(m.subject).not.toContain('https://');
    expect(m.subject).not.toContain('evil.example');
    expect(m.text).not.toContain('https://evil');
    expect(m.text).toContain('evil[.]example');
    expect(m.text).toContain(`${h.config.WEAVE_WEB_ORIGIN}/invite/`);
  });
});

describe('WS-03 jobs: 포기한 작업과 메일 처리기 검증', () => {
  it('WS-03 5번 실패한 작업은 dead로 옮기고 payload의 token을 지운다', async () => {
    const id = uuidv7();
    await h.conn.pool.query(
      `INSERT INTO jobs (id, workspace_id, kind, payload, attempts) VALUES ($1, $2, 'mail.invite', $3, 4)`,
      [
        id,
        devWid,
        JSON.stringify({
          inviteId: 'not-a-uuid',
          token: 'secret-token',
          email: 'x@sae-a.test',
          workspaceName: 'w',
          inviterName: 'i',
          expiresAt: new Date().toISOString(),
        }),
      ],
    );
    await h.conn.redis.lpush('jobs:wake', '1');
    for (let i = 0; i < 50; i++) {
      const { rows } = await h.conn.pool.query('SELECT dead_at FROM jobs WHERE id = $1', [id]);
      if (rows[0]?.dead_at) break;
      await sleep(50);
    }
    const { rows } = await h.conn.pool.query(
      'SELECT dead_at, attempts, payload FROM jobs WHERE id = $1',
      [id],
    );
    expect(rows[0].dead_at).not.toBeNull();
    expect(rows[0].attempts).toBe(5);
    expect(rows[0].payload.token).toBeUndefined();
    await waitForJobs(h); // dead 작업은 기다리지 않는다
  });

  it('WS-03 메일 처리기는 초대가 아직 대기 중이고 토큰이 지금 토큰과 같을 때만 보낸다', async () => {
    const inv = (await alice.api('POST', D('/invites'), { emails: ['stale@sae-a.test'] })).body
      .invites[0];
    await waitForJobs(h);
    const before = h.mail.sent.filter((m) => m.to === 'stale@sae-a.test').length;
    await h.conn.pool.query(
      `INSERT INTO jobs (id, workspace_id, kind, payload) VALUES ($1, $2, 'mail.invite', $3)`,
      [
        uuidv7(),
        devWid,
        JSON.stringify({
          inviteId: inv.id,
          token: 'x'.repeat(43),
          email: 'stale@sae-a.test',
          workspaceName: 'w',
          inviterName: 'i',
          expiresAt: inv.expiresAt,
        }),
      ],
    );
    await h.conn.redis.lpush('jobs:wake', '1');
    await waitForJobs(h);
    expect(h.mail.sent.filter((m) => m.to === 'stale@sae-a.test').length).toBe(before);
  });
});

describe('NOTI-02 안 읽은 수와 목록의 조건 일치', () => {
  it('NOTI-02 나간 비공개 채널의 Activity는 안 읽은 수에서도 빠진다', async () => {
    const priv = await channel(bob, 'sec-left-private', 'private', [carol]);
    await carol.api('POST', W('/activity/read'), { all: true });
    await post(
      bob,
      priv.id,
      docOf({ type: 'mention', attrs: { kind: 'user', userId: carol.userId } }),
    );
    await waitForJobs(h);
    expect((await carol.api('GET', W('/bootstrap'))).body.activity.unreadCount).toBe(1);
    await carol.api('DELETE', W(`/channels/${priv.id}/members/${carol.userId}`));
    expect((await carol.api('GET', W('/bootstrap'))).body.activity.unreadCount).toBe(0);
    expect((await carol.api('GET', W('/activity'))).body.unreadCount).toBe(0);
  });
});

describe('RT-01 PRES-02 게이트웨이 남용', () => {
  const cursor = async (s: Session) => ({
    [wid]: (await s.api('GET', W('/bootstrap'))).body.eventSeq as number,
  });

  it(`RT-01 사용자당 동시 연결이 ${MAX_CONNECTIONS_PER_USER}개를 넘으면 가장 오래된 연결을 끊는다 (4008)`, async () => {
    const s = await login(h, 'kate');
    const c = await cursor(s);
    const conns = [];
    for (let i = 0; i < MAX_CONNECTIONS_PER_USER; i++) {
      conns.push(await connectWs(h, s, c));
      await sleep(5);
    }
    const extra = await connectWs(h, s, c);
    expect(await Promise.race([conns[0]!.closed, sleep(2_000).then(() => -1)])).toBe(4008);
    expect(extra.ws.readyState).toBe(WebSocket.OPEN);
    expect(conns[1]!.ws.readyState).toBe(WebSocket.OPEN);
    [...conns, extra].forEach((x) => x.close());
  });

  it('PRES-02 같은 입력창의 입력 중은 3초에 한 번으로 합치고, 한도는 사용자의 연결 전체에 걸린다', async () => {
    const c = await channel(alice, 'sec-typing', 'public', [bob]);
    const [a1, a2, b] = await Promise.all([
      connectWs(h, alice, await cursor(alice)),
      connectWs(h, alice, await cursor(alice)),
      connectWs(h, bob, await cursor(bob)),
    ]);
    for (let i = 0; i < 5; i++) {
      a1.ws.send(JSON.stringify({ t: 'typing', wid, channelId: c.id }));
      a2.ws.send(JSON.stringify({ t: 'typing', wid, channelId: c.id }));
    }
    await sleep(500);
    const typing = (f: any) =>
      f.t === 'ephemeral' && f.type === 'typing' && f.data.channelId === c.id;
    expect(b.frames.filter(typing)).toHaveLength(1);
    // 서로 다른 스레드 입력창으로 두 연결에서 나눠 보내도 사용자 한도(10초에 20번)는 합산된다
    for (let i = 0; i < 12; i++) {
      a1.ws.send(JSON.stringify({ t: 'typing', wid, channelId: c.id, threadRootId: uuidv7() }));
      a2.ws.send(JSON.stringify({ t: 'typing', wid, channelId: c.id, threadRootId: uuidv7() }));
    }
    await sleep(500);
    const limited = [...a1.frames, ...a2.frames].filter(
      (f) => f.t === 'error' && f.code === 'RATE_LIMITED' && f.frame === 'typing',
    );
    expect(limited.length).toBeGreaterThan(0);
    expect(b.frames.filter(typing).length).toBeLessThanOrEqual(20);
    [a1, a2, b].forEach((x) => x.close());
  });

  it('PRES-01 presence.watch 한도도 사용자 단위다', async () => {
    const [a1, a2] = await Promise.all([
      connectWs(h, dan, await cursor(dan)),
      connectWs(h, dan, await cursor(dan)),
    ]);
    for (let i = 0; i < 6; i++) {
      a1.ws.send(JSON.stringify({ t: 'presence.watch', userIds: [alice.userId] }));
      a2.ws.send(JSON.stringify({ t: 'presence.watch', userIds: [alice.userId] }));
    }
    await sleep(500);
    const limited = [...a1.frames, ...a2.frames].filter(
      (f) => f.t === 'error' && f.frame === 'presence.watch',
    );
    expect(limited).toHaveLength(2);
    void ORIGIN;
    a1.close();
    a2.close();
  });
});
