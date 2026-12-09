import sharp from 'sharp';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  connectWs,
  doc,
  login,
  resetWriteLimits,
  sleep,
  startHarness,
  waitForJobs,
  type Harness,
  type Session,
} from './harness.js';

// ADM 단계: WS-05 설정, WS-06 나가기, ADM-01 역할·소유권, ADM-02 비활성화, ADM-03 §12 관리 행, ADM-04
// 시드: sae-a는 alice 소유자, bob 관리자, 나머지 일반 멤버. weave-dev도 같다(12명)

let h: Harness;
let alice: Session;
let bob: Session;
let carol: Session;
let wid: string;
let devWid: string;

const relogin = async (handle: string) => {
  await h.conn.redis.del('rl:login-ip:127.0.0.1');
  return login(h, handle);
};

beforeAll(async () => {
  h = await startHarness();
  [alice, bob, carol] = await Promise.all([login(h, 'alice'), login(h, 'bob'), login(h, 'carol')]);
  const list = (await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>;
  wid = list.find((w) => w.slug === 'sae-a')!.id;
  devWid = list.find((w) => w.slug === 'weave-dev')!.id;
});
afterAll(async () => h?.close());
beforeEach(async () => {
  if (!h) return;
  await resetWriteLimits(h);
  await h.conn.redis.del('rl:login-ip:127.0.0.1');
});

const W = (p = '', w = wid) => `/workspaces/${w}${p}`;
const uid = async (handle: string) =>
  (
    await h.conn.pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [
      `${handle}@sae-a.test`,
    ])
  ).rows[0]!.id;
const memberOf = async (w: string, u: string) =>
  (
    await h.conn.pool.query<{ role: string; status: string }>(
      'SELECT role, status FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
      [w, u],
    )
  ).rows[0];
const send = async (s: Session, cid: string, contentJson: unknown, w = wid) => {
  await h.conn.redis.del(`rl:msg:${s.userId}`);
  const r = await s.api('POST', W(`/channels/${cid}/messages`, w), {
    clientMsgId: uuidv7(),
    contentJson,
  });
  if (r.status !== 201) throw new Error(`send ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const newChannel = async (s: Session, name: string, memberIds: string[] = [], w = wid) => {
  const r = await s.api('POST', W('/channels', w), { name, type: 'public', memberIds });
  if (r.status !== 201) throw new Error(`channel ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.id as string;
};
const eventsSince = async (seq: number, type: string, w = wid) =>
  (
    await h.conn.pool.query<{ payload: any; audience_kind: string }>(
      'SELECT payload, audience_kind FROM events WHERE workspace_id = $1 AND seq > $2 AND type = $3 ORDER BY seq',
      [w, seq, type],
    )
  ).rows;
const eventSeq = async (w = wid) =>
  Number(
    (
      await h.conn.pool.query<{ last_seq: string }>(
        'SELECT last_seq FROM workspace_event_counters WHERE workspace_id = $1',
        [w],
      )
    ).rows[0]!.last_seq,
  );
const setStatus = (s: Session, target: string, status: 'active' | 'deactivated', w = wid) =>
  s.api('PATCH', W(`/members/${target}`, w), { status });
const mentionDoc = (userId: string, t: string) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'mention', attrs: { kind: 'user', userId, label: '' } },
        { type: 'text', text: ` ${t}` },
      ],
    },
  ],
});

describe('ADM-03 §12 관리 행 권한 조합 (HTTP)', () => {
  it('ADM-03 WS-05 워크스페이스 설정 변경: 멤버 403, 관리자·소유자 200', async () => {
    expect((await carol.api('PATCH', W(), { name: '세아상역' })).status).toBe(403);
    expect((await bob.api('PATCH', W(), { name: '세아상역' })).status).toBe(200);
    expect((await alice.api('PATCH', W(), { name: '세아상역' })).status).toBe(200);
  });

  it('ADM-03 WS-05 slug 변경: 멤버·관리자 403, 소유자만 (같은 slug는 변경 없음)', async () => {
    expect((await carol.api('PATCH', W(), { slug: 'sae-a' })).status).toBe(403);
    expect((await bob.api('PATCH', W(), { slug: 'sae-a' })).status).toBe(403);
    const r = await alice.api('PATCH', W(), { slug: 'sae-a' });
    expect(r.status).toBe(200);
    expect(r.body.slug).toBe('sae-a');
  });

  it('ADM-03 ADM-01 관리자 멤버 목록: 멤버 403, 관리자·소유자 200', async () => {
    expect((await carol.api('GET', W('/members'))).status).toBe(403);
    expect((await bob.api('GET', W('/members'))).status).toBe(200);
    expect((await alice.api('GET', W('/members'))).status).toBe(200);
  });

  it('ADM-03 ADM-02 비활성화: 행위자(멤버·관리자·소유자) × 대상(멤버·관리자·소유자·자기 자신)', async () => {
    const [dave, erin, frank] = await Promise.all([uid('dave'), uid('erin'), uid('frank')]);
    // 두 번째 관리자
    expect((await alice.api('PATCH', W(`/members/${frank}`), { role: 'admin' })).status).toBe(200);
    // 멤버는 아무도 비활성화할 수 없다
    for (const t of [dave, bob.userId, alice.userId, carol.userId])
      expect((await setStatus(carol, t, 'deactivated')).status).toBe(403);
    // 관리자: 일반 멤버만
    expect((await setStatus(bob, frank, 'deactivated')).status).toBe(403);
    expect((await setStatus(bob, alice.userId, 'deactivated')).status).toBe(403);
    expect((await setStatus(bob, bob.userId, 'deactivated')).status).toBe(403);
    expect((await setStatus(bob, erin, 'deactivated')).status).toBe(200);
    expect((await setStatus(bob, erin, 'active')).status).toBe(200);
    // 소유자: 멤버·관리자, 자기 자신(소유자)은 안 된다
    expect((await setStatus(alice, alice.userId, 'deactivated')).status).toBe(403);
    expect((await setStatus(alice, erin, 'deactivated')).status).toBe(200);
    expect((await setStatus(alice, frank, 'deactivated')).status).toBe(200);
    // 재활성화도 같은 권한: 관리자는 비활성화된 관리자를 되살릴 수 없다
    expect((await setStatus(bob, frank, 'active')).status).toBe(403);
    expect((await setStatus(carol, erin, 'active')).status).toBe(403);
    expect((await setStatus(alice, frank, 'active')).status).toBe(200);
    expect((await setStatus(bob, erin, 'active')).status).toBe(200);
    expect((await alice.api('PATCH', W(`/members/${frank}`), { role: 'member' })).status).toBe(200);
    expect(await memberOf(wid, frank)).toEqual({ role: 'member', status: 'active' });
  });

  it('ADM-03 ADM-01 관리자 지정·해제: 멤버·관리자 403, 소유자만. 소유자·자기 자신은 대상이 아니다', async () => {
    const dave = await uid('dave');
    expect((await carol.api('PATCH', W(`/members/${dave}`), { role: 'admin' })).status).toBe(403);
    expect((await bob.api('PATCH', W(`/members/${dave}`), { role: 'admin' })).status).toBe(403);
    expect((await bob.api('PATCH', W(`/members/${alice.userId}`), { role: 'member' })).status).toBe(
      403,
    );
    expect(
      (await alice.api('PATCH', W(`/members/${alice.userId}`), { role: 'admin' })).status,
    ).toBe(403);
    const since = await eventSeq();
    const r = await alice.api('PATCH', W(`/members/${dave}`), { role: 'admin' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ role: 'admin', status: 'active', user: { id: dave } });
    expect((await eventsSince(since, 'member.role_changed')).map((e) => e.payload)).toEqual([
      { userId: dave, role: 'admin' },
    ]);
    expect((await alice.api('PATCH', W(`/members/${dave}`), { role: 'member' })).status).toBe(200);
    // 소유자 지정은 이 경로로 할 수 없다 (transfer-ownership)
    expect((await alice.api('PATCH', W(`/members/${dave}`), { role: 'owner' })).status).toBe(400);
  });

  it('ADM-03 ADM-01 소유권 이전: 멤버·관리자 403, 소유자는 비밀번호가 틀리면 403 PASSWORD_CONFIRMATION_FAILED', async () => {
    const body = { userId: carol.userId, password: 'weave-dev-1234' };
    expect((await carol.api('POST', W('/transfer-ownership'), body)).status).toBe(403);
    expect((await bob.api('POST', W('/transfer-ownership'), body)).status).toBe(403);
    const wrong = await alice.api('POST', W('/transfer-ownership'), { ...body, password: 'nope' });
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.code).toBe('PASSWORD_CONFIRMATION_FAILED');
    expect(await memberOf(wid, alice.userId)).toMatchObject({ role: 'owner' });
  });

  it('ADM-03 다른 워크스페이스 사람이나 없는 사용자를 대상으로 하면 404', async () => {
    expect((await setStatus(alice, uuidv7(), 'deactivated')).status).toBe(404);
    // weave-dev에는 12명만 있다: 13번째 사용자(noah)는 그 워크스페이스 멤버가 아니다
    expect((await setStatus(alice, await uid('noah'), 'deactivated', devWid)).status).toBe(404);
  });
});

describe('ADM-01 멤버 목록·역할·소유권', () => {
  it('ADM-01 관리자 화면 멤버 목록: 이름·이메일·역할·가입일·마지막 활동, 검색·필터·페이지', async () => {
    await carol.api('GET', W('/bootstrap')); // 마지막 활동 갱신
    await sleep(100);
    const all = await bob.api('GET', W('/members?limit=10'));
    expect(all.status).toBe(200);
    expect(all.body.members).toHaveLength(10);
    expect(all.body.nextCursor).toEqual(expect.any(String));
    const next = await bob.api('GET', W(`/members?limit=10&cursor=${all.body.nextCursor}`));
    expect(next.body.members.map((m: any) => m.user.id)).not.toContain(all.body.members[0].user.id);
    const q = await bob.api('GET', W('/members?q=carol'));
    expect(q.body.members).toHaveLength(1);
    expect(q.body.members[0]).toMatchObject({
      user: { id: carol.userId, email: 'carol@sae-a.test' },
      role: 'member',
      status: 'active',
      joinedAt: expect.any(String),
      lastActiveAt: expect.any(String),
      deactivatedAt: null,
    });
    const admins = await bob.api('GET', W('/members?role=owner'));
    expect(admins.body.members.map((m: any) => m.user.id)).toEqual([alice.userId]);
    expect((await bob.api('GET', W('/members?cursor=garbage'))).status).toBe(400);
  });

  it('ADM-01 소유권 이전: 비밀번호를 확인하고, 소유자는 1명, 이전 소유자는 관리자가 된다', async () => {
    const devBob = await memberOf(devWid, bob.userId);
    expect(devBob?.status).toBe('active');
    const since = await eventSeq(devWid);
    const r = await alice.api('POST', W('/transfer-ownership', devWid), {
      userId: bob.userId,
      password: 'weave-dev-1234',
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ownerId: bob.userId, role: 'admin' });
    const owners = await h.conn.pool.query(
      `SELECT user_id FROM workspace_members WHERE workspace_id = $1 AND role = 'owner'`,
      [devWid],
    );
    expect(owners.rows.map((x) => x.user_id)).toEqual([bob.userId]);
    expect(await memberOf(devWid, alice.userId)).toMatchObject({ role: 'admin' });
    expect((await eventsSince(since, 'member.role_changed', devWid)).map((e) => e.payload)).toEqual(
      [
        { userId: bob.userId, role: 'owner' },
        { userId: alice.userId, role: 'admin' },
      ],
    );
    expect(
      (await eventsSince(since, 'workspace.updated', devWid))[0]!.payload.workspace,
    ).toMatchObject({ ownerId: bob.userId });
    // 이제 alice는 소유자가 아니다
    expect(
      (
        await alice.api('POST', W('/transfer-ownership', devWid), {
          userId: carol.userId,
          password: 'weave-dev-1234',
        })
      ).status,
    ).toBe(403);
    // 되돌린다
    expect(
      (
        await bob.api('POST', W('/transfer-ownership', devWid), {
          userId: alice.userId,
          password: 'weave-dev-1234',
        })
      ).status,
    ).toBe(200);
  });
});

describe('ADM-02 멤버 비활성화', () => {
  it('ADM-02 비활성화하면 2초 안에 그 워크스페이스 이벤트만 끊기고(본인 대상 member.deactivated가 마지막, 연결은 유지) 그 워크스페이스 REST는 404, 다른 워크스페이스는 계속 쓴다', async () => {
    // grace는 sae-a와 weave-dev 둘 다 멤버다 (weave-dev 시드 12명 = alice~leo)
    const grace = await relogin('grace');
    const cid = await newChannel(alice, `adm-gw-${Date.now() % 1e6}`, [grace.userId]);
    const devCid = await newChannel(
      alice,
      `adm-gw-dev-${Date.now() % 1e6}`,
      [grace.userId],
      devWid,
    );
    const ws = await connectWs(h, grace);
    const watcher = await connectWs(h, carol);
    const t0 = Date.now();
    expect((await setStatus(alice, grace.userId, 'deactivated')).status).toBe(200);
    const mine = await ws.waitFor(
      (f) => f.t === 'event' && f.type === 'member.deactivated' && f.wid === wid,
    );
    expect(mine.data).toEqual({ userId: grace.userId });
    expect(Date.now() - t0).toBeLessThan(2_000);
    // 다른 멤버도 받는다 (이름 옆 "(비활성화됨)" 표시용)
    await watcher.waitFor((f) => f.t === 'event' && f.type === 'member.deactivated');
    // 그 워크스페이스의 이후 이벤트는 오지 않는다
    await send(alice, cid, doc('비활성화 뒤 메시지'));
    // 다른 워크스페이스 이벤트는 같은 연결로 계속 온다 (연결을 닫지 않는다)
    await send(alice, devCid, doc('다른 워크스페이스 메시지'), devWid);
    await ws.waitFor((f) => f.t === 'event' && f.wid === devWid && f.type === 'message.created');
    await sleep(200);
    expect(
      ws
        .events()
        .filter((e) => e.wid === wid && e.seq > mine.seq)
        .map((e) => e.type),
    ).toEqual([]);
    expect(ws.ws.readyState).toBe(ws.ws.OPEN);
    // 세션은 그대로: 그 워크스페이스 REST만 404, 다른 워크스페이스·계정 API는 정상
    expect((await grace.api('GET', '/me')).status).toBe(200);
    expect((await grace.api('GET', W('/bootstrap'))).status).toBe(404);
    expect((await grace.api('GET', W(`/channels/${cid}/messages`))).status).toBe(404);
    expect((await grace.api('GET', W('/bootstrap', devWid))).status).toBe(200);
    expect(
      ((await grace.api('GET', '/workspaces')).body as Array<{ id: string }>).map((w) => w.id),
    ).toEqual(expect.not.arrayContaining([wid]));
    // 다시 연결해도 그 워크스페이스는 구독 대상이 아니다
    const ws2 = await connectWs(h, grace, { [wid]: 0 });
    const ready = ws2.frames.find((f) => f.t === 'ready');
    expect(Object.keys(ready.cursors)).toEqual([devWid]);
    ws.close();
    ws2.close();
    watcher.close();
    await setStatus(alice, grace.userId, 'active');
  });

  it('ADM-02 비활성화로 활성 워크스페이스가 하나도 남지 않으면 세션을 모두 폐기한다 (연결 4001, 토큰 401)', async () => {
    // olivia는 sae-a에만 있다
    const olivia = await relogin('olivia');
    const ws = await connectWs(h, olivia);
    expect((await setStatus(bob, olivia.userId, 'deactivated')).status).toBe(200);
    await ws.waitFor((f) => f.t === 'event' && f.type === 'member.deactivated');
    expect(await Promise.race([ws.closed, sleep(2_000).then(() => -1)])).toBe(4001);
    expect((await olivia.api('GET', '/me')).status).toBe(401);
    const revoked = await h.conn.pool.query(
      `SELECT count(*)::int AS n FROM sessions WHERE user_id = $1 AND revoked_at IS NULL`,
      [olivia.userId],
    );
    expect(revoked.rows[0].n).toBe(0);
    await setStatus(bob, olivia.userId, 'active');
  });

  it('ADM-02 PRES-01 비활성화되면 더는 워크스페이스를 함께 쓰지 않는 사람과의 프레즌스 구독이 양쪽 모두 정리된다', async () => {
    // grace: sae-a + weave-dev, paul: sae-a만 → grace를 sae-a에서 비활성화하면 둘은 함께 쓰는 워크스페이스가 없다
    const grace = await relogin('grace');
    const paul = await relogin('paul');
    const g = await connectWs(h, grace);
    const p = await connectWs(h, paul);
    g.ws.send(JSON.stringify({ t: 'presence.watch', userIds: [paul.userId] }));
    p.ws.send(JSON.stringify({ t: 'presence.watch', userIds: [grace.userId] }));
    await g.waitFor((f) => f.type === 'presence' && f.data.userId === paul.userId);
    await p.waitFor((f) => f.type === 'presence' && f.data.userId === grace.userId);
    expect((await setStatus(alice, grace.userId, 'deactivated')).status).toBe(200);
    await g.waitFor((f) => f.t === 'event' && f.type === 'member.deactivated');
    await p.waitFor((f) => f.t === 'event' && f.type === 'member.deactivated');
    await sleep(300);
    const mark = { g: g.frames.length, p: p.frames.length };
    // 양쪽 모두 상태가 바뀌어도(연결 종료 → offline, 자리비움 설정) 서로 받지 않는다
    await paul.api('PUT', '/me/presence', { manual: 'away' });
    await grace.api('PUT', '/me/presence', { manual: 'away' });
    await sleep(500);
    expect(
      g.frames.slice(mark.g).filter((f) => f.type === 'presence' && f.data.userId === paul.userId),
    ).toEqual([]);
    expect(
      p.frames.slice(mark.p).filter((f) => f.type === 'presence' && f.data.userId === grace.userId),
    ).toEqual([]);
    await paul.api('PUT', '/me/presence', { manual: 'auto' });
    await grace.api('PUT', '/me/presence', { manual: 'auto' });
    g.close();
    p.close();
    await setStatus(alice, grace.userId, 'active');
  });

  it('ADM-02 메시지는 남고 bootstrap에서 비활성화된 사람은 inactiveUsers로만 온다(멘션 자동완성·DM 대상에서 빠짐)', async () => {
    const iris = await relogin('iris');
    const cid = await newChannel(alice, `adm-keep-${Date.now() % 1e6}`, [iris.userId]);
    const m = await send(iris, cid, doc('퇴사 전 메시지'));
    expect((await setStatus(bob, iris.userId, 'deactivated')).status).toBe(200);
    const list = await alice.api('GET', W(`/channels/${cid}/messages`));
    expect(list.body.messages.map((x: any) => x.id)).toContain(m.message?.id ?? m.id);
    const boot = (await alice.api('GET', W('/bootstrap'))).body;
    expect(boot.users.map((u: any) => u.id)).not.toContain(iris.userId);
    const gone = boot.inactiveUsers.find((x: any) => x.user.id === iris.userId);
    expect(gone.status).toBe('deactivated');
    // 이름 표시에 필요한 최소 필드만 (이메일·직함·상태·방해금지는 주지 않는다)
    expect(Object.keys(gone.user).sort()).toEqual(
      ['avatarUrl', 'avatarUrls', 'displayName', 'id', 'name'].sort(),
    );
    // 채널 멤버 목록(멘션 자동완성 후보)에서 빠진다
    const members = (await alice.api('GET', W(`/channels/${cid}/members`))).body;
    expect(members.map((x: any) => x.userId)).not.toContain(iris.userId);
    // DM 대상이 될 수 없다
    expect(
      (await alice.api('POST', W('/conversations/dm'), { userIds: [iris.userId] })).status,
    ).toBe(404);
    // 사람 검색·빠른 전환기에서 빠진다
    const people = (await alice.api('GET', W('/search/people?q=장예린'))).body;
    expect(people.users.map((u: any) => u.id)).not.toContain(iris.userId);
    const qs = (await alice.api('GET', W('/quick-switch?q=장예린'))).body;
    expect(JSON.stringify(qs.items)).not.toContain(iris.userId);
    // 관리자 목록에는 비활성화 상태로 보인다
    const admin = (await bob.api('GET', W('/members?status=deactivated'))).body;
    expect(admin.members.map((x: any) => x.user.id)).toContain(iris.userId);
    await setStatus(bob, iris.userId, 'active');
  });

  it('ADM-02 비활성화된 사람에게는 멘션 뱃지·Activity·푸시·이메일이 가지 않는다', async () => {
    const jack = await relogin('jack');
    const cid = await newChannel(alice, `adm-noti-${Date.now() % 1e6}`, [jack.userId]);
    await jack.api('POST', '/me/push-subscriptions', {
      endpoint: `https://push.example/${jack.userId}/adm`,
      keys: { p256dh: 'BOr_x-1abc', auth: 'k9_-abc' },
    });
    expect((await setStatus(alice, jack.userId, 'deactivated')).status).toBe(200);
    h.push.sent.length = 0;
    const before = h.mail.sent.length;
    await send(alice, cid, mentionDoc(jack.userId, 'ADM-SECRET'));
    await waitForJobs(h);
    await h.conn.pool.query(`UPDATE jobs SET run_at = now() WHERE kind = 'notify.email'`);
    await h.conn.redis.lpush('jobs:wake', '1');
    await waitForJobs(h);
    const inbox = await h.conn.pool.query('SELECT 1 FROM mention_inbox WHERE user_id = $1', [
      jack.userId,
    ]);
    expect(inbox.rows).toEqual([]);
    const acts = await h.conn.pool.query(
      'SELECT 1 FROM activities WHERE user_id = $1 AND channel_id = $2',
      [jack.userId, cid],
    );
    expect(acts.rows).toEqual([]);
    expect(h.push.sent.filter((p) => p.payload.body?.includes('ADM-SECRET'))).toEqual([]);
    expect(h.mail.sent.slice(before).some((m) => m.to.includes('jack'))).toBe(false);
    await setStatus(alice, jack.userId, 'active');
  });

  it('ADM-02 RT-03 비활성화된 사람은 /sync로 그 워크스페이스를 받지 못하고, presence.watch 대상도 되지 않는다', async () => {
    const kate = await relogin('olivia');
    expect((await setStatus(alice, kate.userId, 'deactivated')).status).toBe(200);
    const k2 = await relogin('olivia');
    const sync = await k2.api('GET', `/sync?cursors=${wid}:0`);
    expect(sync.status).toBe(200);
    expect(sync.body.workspaces.map((w: any) => w.wid)).not.toContain(wid);
    // carol이 olivia를 구독해도 함께 있는 활성 워크스페이스가 없으면 프레즌스를 받지 않는다.
    // (olivia는 weave-dev 멤버가 아니다 — 시드 12명은 alice~leo)
    const ws = await connectWs(h, carol);
    ws.ws.send(JSON.stringify({ t: 'presence.watch', userIds: [kate.userId] }));
    await sleep(400);
    expect(ws.frames.filter((f) => f.type === 'presence' && f.data.userId === kate.userId)).toEqual(
      [],
    );
    ws.close();
    await setStatus(alice, kate.userId, 'active');
  });

  it('ADM-02 다시 활성화하면 이전 채널 멤버십(비공개 포함)이 복원되고 member.reactivated가 간다', async () => {
    const leo = await relogin('leo');
    const priv = (
      await alice.api('POST', W('/channels'), {
        name: `adm-restore-${Date.now() % 1e6}`,
        type: 'private',
        memberIds: [leo.userId],
      })
    ).body.id as string;
    expect((await setStatus(alice, leo.userId, 'deactivated')).status).toBe(200);
    const since = await eventSeq();
    const r = await setStatus(alice, leo.userId, 'active');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'active', deactivatedAt: null });
    const ev = await eventsSince(since, 'member.reactivated');
    expect(ev[0]!.payload).toMatchObject({ user: { id: leo.userId }, role: 'member' });
    const again = await relogin('leo');
    const boot = (await again.api('GET', W('/bootstrap'))).body;
    expect(boot.channels.map((c: any) => c.id)).toContain(priv);
    expect(boot.users.map((u: any) => u.id)).toContain(leo.userId);
  });
});

describe('WS-06 워크스페이스 나가기', () => {
  it('WS-06 소유자는 소유권을 이전한 뒤에만 나갈 수 있다 (409 OWNER_MUST_TRANSFER)', async () => {
    const r = await alice.api('POST', W('/leave'));
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('OWNER_MUST_TRANSFER');
  });

  it('WS-06 나가면 메시지는 남고, 채널에서 빠지고(member_left), 그 연결은 그 워크스페이스 구독이 끊긴다', async () => {
    const mia = await relogin('mia');
    const cid = await newChannel(alice, `adm-leave-${Date.now() % 1e6}`, [mia.userId]);
    const m = await send(mia, cid, doc('떠나기 전 메시지'));
    const ws = await connectWs(h, mia);
    const since = await eventSeq();
    expect((await mia.api('POST', W('/leave'))).status).toBe(204);
    await ws.waitFor((f) => f.t === 'event' && f.type === 'member.left');
    expect((await eventsSince(since, 'channel.member_left')).length).toBeGreaterThan(0);
    await send(alice, cid, doc('나간 뒤 메시지'));
    await sleep(300);
    expect(
      ws
        .events()
        .filter((e) => e.type === 'message.created' && e.seq > since)
        .map((e) => e.data.message.contentText),
    ).toEqual([]);
    ws.close();
    expect((await mia.api('GET', W('/bootstrap'))).status).toBe(404);
    const list = await alice.api('GET', W(`/channels/${cid}/messages`));
    expect(list.body.messages.map((x: any) => x.id)).toContain(m.message?.id ?? m.id);
    expect(await memberOf(wid, mia.userId)).toMatchObject({ status: 'left' });
    const boot = (await alice.api('GET', W('/bootstrap'))).body;
    expect(boot.inactiveUsers).toContainEqual({
      user: expect.objectContaining({ id: mia.userId }),
      status: 'left',
    });
  });

  it('WS-06 03 §17 Q7 잠정: 관리자였던 사람이 나갔다가 다시 초대로 들어오면 일반 멤버로 시작한다', async () => {
    const noah = await relogin('noah');
    expect((await alice.api('PATCH', W(`/members/${noah.userId}`), { role: 'admin' })).status).toBe(
      200,
    );
    expect((await noah.api('POST', W('/leave'))).status).toBe(204);
    const link = (await alice.api('POST', W('/invite-links'), { expiresIn: '1d', maxUses: null }))
      .body;
    const acc = await noah.api('POST', `/invites/${link.token}/accept`);
    expect(acc.status).toBe(200);
    expect(acc.body.workspace.role).toBe('member');
    expect(await memberOf(wid, noah.userId)).toEqual({ role: 'member', status: 'active' });
  });
});

describe('WS-05 워크스페이스 설정', () => {
  it('WS-05 이름·파일 한도·기본 채널을 바꾸면 workspace.updated가 가고 bootstrap·업로드 한도에 반영된다', async () => {
    const cid = await newChannel(alice, `adm-default-${Date.now() % 1e6}`);
    const since = await eventSeq();
    const r = await bob.api('PATCH', W(), {
      name: '세아상역 본사',
      maxFileSizeMb: 1,
      defaultChannelIds: [cid],
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      name: '세아상역 본사',
      settings: { maxFileSizeMb: 1, defaultChannelIds: [cid] },
      role: 'admin',
    });
    const ev = await eventsSince(since, 'workspace.updated');
    expect(ev[0]!.payload.workspace).toMatchObject({ name: '세아상역 본사' });
    expect(ev[0]!.payload.workspace.role).toBeUndefined();
    expect((await carol.api('GET', W('/bootstrap'))).body.limits.maxFileSizeMb).toBe(1);
    expect((await carol.api('GET', W())).body.settings.maxFileSizeMb).toBe(1);
    const big = await carol.api('POST', W('/files'), {
      name: 'big.bin',
      size: 2 * 1024 * 1024,
      mime: 'application/octet-stream',
    });
    expect(big.status).toBe(413);
    // 기본 채널은 공개·보관 안 된 채널만
    const priv = (
      await alice.api('POST', W('/channels'), {
        name: `adm-priv-${Date.now() % 1e6}`,
        type: 'private',
        memberIds: [],
      })
    ).body.id;
    const bad = await bob.api('PATCH', W(), { defaultChannelIds: [priv] });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.channelIds).toEqual([priv]);
    expect((await bob.api('PATCH', W(), { maxFileSizeMb: 5000 })).status).toBe(400);
    expect(
      (await bob.api('PATCH', W(), { name: '세아상역', maxFileSizeMb: 100, defaultChannelIds: [] }))
        .status,
    ).toBe(200);
  });

  it('WS-05 03 §17 Q6 잠정: 초대 권한을 "관리자만"으로 바꾸면 일반 멤버가 만든 초대 링크는 폐기되고 관리자 링크·이메일 초대는 남는다', async () => {
    const mine = (await carol.api('POST', W('/invite-links'), { expiresIn: '7d', maxUses: 5 }))
      .body;
    const admins = (await bob.api('POST', W('/invite-links'), { expiresIn: '7d', maxUses: 5 }))
      .body;
    const email = await carol.api('POST', W('/invites'), { emails: ['q6-new@sae-a.test'] });
    expect(email.status).toBeLessThan(300);
    expect((await alice.api('PATCH', W(), { whoCanInvite: 'admins' })).status).toBe(200);
    const links = await h.conn.pool.query<{ id: string; revoked_at: Date | null }>(
      'SELECT id, revoked_at FROM invite_links WHERE id = ANY($1)',
      [[mine.id, admins.id]],
    );
    const byId = new Map(links.rows.map((l) => [l.id, l.revoked_at]));
    expect(byId.get(mine.id)).not.toBeNull();
    expect(byId.get(admins.id)).toBeNull();
    const inv = await h.conn.pool.query(
      `SELECT revoked_at FROM workspace_invites WHERE workspace_id = $1 AND email = 'q6-new@sae-a.test'`,
      [wid],
    );
    expect(inv.rows[0].revoked_at).toBeNull();
    // 이제 일반 멤버는 초대할 수 없다
    expect(
      (await carol.api('POST', W('/invite-links'), { expiresIn: '1d', maxUses: null })).status,
    ).toBe(403);
    expect((await alice.api('PATCH', W(), { whoCanInvite: 'members' })).status).toBe(200);
  });

  it('WS-05 03 §17 Q6 확장: 초대 권한이 "관리자만"일 때 관리자를 일반 멤버로 내리면 그 사람이 만든 초대 링크도 폐기된다', async () => {
    const quinn = await relogin('quinn');
    expect(
      (await alice.api('PATCH', W(`/members/${quinn.userId}`), { role: 'admin' })).status,
    ).toBe(200);
    expect((await alice.api('PATCH', W(), { whoCanInvite: 'admins' })).status).toBe(200);
    const link = (await quinn.api('POST', W('/invite-links'), { expiresIn: '7d', maxUses: 5 }))
      .body;
    expect(link.id).toEqual(expect.any(String));
    expect(
      (await alice.api('PATCH', W(`/members/${quinn.userId}`), { role: 'member' })).status,
    ).toBe(200);
    const row = await h.conn.pool.query('SELECT revoked_at FROM invite_links WHERE id = $1', [
      link.id,
    ]);
    expect(row.rows[0].revoked_at).not.toBeNull();
    expect((await alice.api('PATCH', W(), { whoCanInvite: 'members' })).status).toBe(200);
  });

  it('WS-05 이전 slug는 워크스페이스당 최근 3개만 남기고, slug 변경은 워크스페이스당 하루 5번', async () => {
    await h.conn.redis.del(`rl:slug-change:${devWid}`);
    for (const s of ['dev-cap-1', 'dev-cap-2', 'dev-cap-3', 'dev-cap-4'])
      expect((await alice.api('PATCH', W('', devWid), { slug: s })).status).toBe(200);
    const hist = await h.conn.pool.query(
      'SELECT old_slug FROM workspace_slug_history WHERE workspace_id = $1 ORDER BY changed_at',
      [devWid],
    );
    expect(hist.rows.map((r) => r.old_slug)).toEqual(['dev-cap-1', 'dev-cap-2', 'dev-cap-3']);
    // 가장 오래된 'weave-dev'는 지워졌다 → 다른 워크스페이스가 쓸 수 있는 상태
    expect((await carol.api('GET', '/workspaces/by-slug/weave-dev')).status).toBe(404);
    expect((await alice.api('PATCH', W('', devWid), { slug: 'dev-cap-5' })).status).toBe(200);
    const sixth = await alice.api('PATCH', W('', devWid), { slug: 'dev-cap-6' });
    expect(sixth.status).toBe(429);
    expect(sixth.headers['retry-after']).toEqual(expect.any(String));
    // 같은 slug로 보내는 것(변경 없음)은 세지 않는다
    expect((await alice.api('PATCH', W('', devWid), { slug: 'dev-cap-5' })).status).toBe(200);
    await h.conn.redis.del(`rl:slug-change:${devWid}`);
    expect((await alice.api('PATCH', W('', devWid), { slug: 'weave-dev' })).status).toBe(200);
  });

  it('WS-05 slug를 바꾸면 30일 동안 이전 slug로 찾아 새 slug를 알려주고, 그동안 다른 워크스페이스가 쓸 수 없다', async () => {
    const r = await alice.api('PATCH', W('', devWid), { slug: 'weave-dev-2' });
    expect(r.status).toBe(200);
    expect(r.body.slug).toBe('weave-dev-2');
    const old = await carol.api('GET', '/workspaces/by-slug/weave-dev');
    expect(old.body).toEqual({ workspaceId: devWid, slug: 'weave-dev-2', redirected: true });
    const cur = await carol.api('GET', '/workspaces/by-slug/weave-dev-2');
    expect(cur.body).toEqual({ workspaceId: devWid, slug: 'weave-dev-2', redirected: false });
    // weave-dev 멤버가 아닌 사람에게는 있는지조차 알려주지 않는다
    const noah = await relogin('noah');
    expect((await noah.api('GET', '/workspaces/by-slug/weave-dev')).status).toBe(404);
    // 다른 워크스페이스가 새로 만들거나 바꿔서 가져갈 수 없다
    expect(
      (await carol.api('POST', '/workspaces', { name: '가로채기', slug: 'weave-dev' })).status,
    ).toBe(409);
    expect((await alice.api('PATCH', W(), { slug: 'weave-dev' })).status).toBe(409);
    // 30일이 지나면 리디렉트가 끝나고 다른 워크스페이스가 쓸 수 있다
    await h.conn.pool.query(
      `UPDATE workspace_slug_history SET changed_at = now() - interval '31 days' WHERE old_slug = 'weave-dev'`,
    );
    expect((await carol.api('GET', '/workspaces/by-slug/weave-dev')).status).toBe(404);
    // 원래 워크스페이스는 이전 slug로 되돌아갈 수 있다
    expect((await alice.api('PATCH', W('', devWid), { slug: 'weave-dev' })).status).toBe(200);
    expect((await carol.api('GET', '/workspaces/by-slug/weave-dev')).body.redirected).toBe(false);
  });

  it('WS-05 아이콘을 올리면 Worker가 정사각형 32/72/192를 만들고 workspace.updated로 서명 URL이 퍼진다', async () => {
    const body = await sharp({
      create: { width: 400, height: 200, channels: 3, background: { r: 0, g: 119, b: 200 } },
    })
      .png()
      .toBuffer();
    expect(
      (await carol.api('POST', W('/icon'), { size: body.length, mime: 'image/png' })).status,
    ).toBe(403);
    const prep = (await bob.api('POST', W('/icon'), { size: body.length, mime: 'image/png' })).body;
    await fetch(prep.upload.url, { method: 'PUT', headers: prep.upload.headers, body });
    const since = await eventSeq();
    expect((await bob.api('POST', W('/icon/complete'), { uploadId: prep.uploadId })).status).toBe(
      200,
    );
    await waitForJobs(h, 20_000);
    const w = (await carol.api('GET', W())).body;
    expect(w.iconUrls).toMatchObject({ s32: expect.any(String), s192: expect.any(String) });
    expect(w.iconUrl).toBe(w.iconUrls.s192);
    const ev = await eventsSince(since, 'workspace.updated');
    expect(ev.at(-1)!.payload.workspace.iconUrls.s72).toBe(w.iconUrls.s72);
    const path = (u: string) => new URL(u).pathname.replace(/^\/api\/v1/, '') + new URL(u).search;
    const inject = (url: string) =>
      h.app
        .getHttpAdapter()
        .getInstance()
        .inject({ method: 'GET', url: `/api/v1${url}` });
    const img = await inject(path(w.iconUrls.s72));
    expect(img.statusCode).toBe(200);
    expect((await sharp(img.rawPayload).metadata()).width).toBe(72);
    expect((await inject(path(w.iconUrls.s72).replace(/sig=[^&]+/, 'sig=bad'))).statusCode).toBe(
      404,
    );
    const removed = await bob.api('DELETE', W('/icon'));
    expect(removed.body.iconUrls).toBeNull();
    expect((await inject(path(w.iconUrls.s72))).statusCode).toBe(404);
  });
});

describe('ADM-04 전송 보안·남용 방지', () => {
  it('ADM-04 Refresh 쿠키는 HttpOnly·SameSite=Lax이고, 다른 출처의 로그인·토큰 갱신은 403', async () => {
    const inject = h.app.getHttpAdapter().getInstance();
    const ok = await inject.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: 'http://localhost:5173' },
      payload: { email: 'carol@sae-a.test', password: 'weave-dev-1234' },
    });
    expect(ok.statusCode).toBe(200);
    const setCookie = String(ok.headers['set-cookie']);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Path=\/api\/v1\/auth/);
    const evil = await inject.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: 'https://evil.example' },
      payload: { email: 'carol@sae-a.test', password: 'weave-dev-1234' },
    });
    expect(evil.statusCode).toBe(403);
    const refresh = await inject.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { cookie: carol.refreshCookie, 'sec-fetch-site': 'cross-site' },
    });
    expect(refresh.statusCode).toBe(403);
  });

  it('ADM-04 API 응답에 보안 헤더(nosniff, CSP, frame-ancestors)와 Cache-Control: no-store가 붙는다', async () => {
    const r = await carol.api('GET', '/me');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(String(r.headers['content-security-policy'])).toContain("default-src 'none'");
    expect(String(r.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
    expect(r.headers['cache-control']).toBe('no-store');
  });

  it('ADM-04 Rate limit: 메시지 초당 5건, 관리 동작·검색·초대에도 한도가 있다 (429 + Retry-After)', async () => {
    const cid = (
      (await carol.api('GET', W('/bootstrap'))).body.channels.find(
        (c: any) => c.name === 'general',
      ) as { id: string }
    ).id;
    await h.conn.redis.del(`rl:msg:${carol.userId}`);
    const codes: number[] = [];
    for (let i = 0; i < 6; i++)
      codes.push(
        (
          await carol.api('POST', W(`/channels/${cid}/messages`), {
            clientMsgId: uuidv7(),
            contentJson: doc(`rl ${i}`),
          })
        ).status,
      );
    expect(codes.slice(0, 5).every((c) => c === 201)).toBe(true);
    expect(codes[5]).toBe(429);
    await h.conn.redis.set(`rl:member-admin:${alice.userId}`, '60', 'EX', 60);
    const r = await setStatus(alice, await uid('dave'), 'deactivated');
    expect(r.status).toBe(429);
    expect(r.headers['retry-after']).toEqual(expect.any(String));
    await h.conn.redis.set(`rl:search:${carol.userId}`, '60', 'EX', 60);
    expect((await carol.api('GET', W('/search/messages?q=배포'))).status).toBe(429);
    await h.conn.redis.set(`rl:invite-create:${carol.userId}`, '20', 'EX', 60);
    expect(
      (await carol.api('POST', W('/invite-links'), { expiresIn: '1d', maxUses: null })).status,
    ).toBe(429);
    await h.conn.redis.set(`rl:file-upload:${carol.userId}`, '60', 'EX', 60);
    expect(
      (await carol.api('POST', W('/files'), { name: 'a.txt', size: 10, mime: 'text/plain' }))
        .status,
    ).toBe(429);
  });
});
