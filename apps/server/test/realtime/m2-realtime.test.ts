import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  connectWs,
  doc,
  login,
  resetWriteLimits,
  sleep,
  startHarness,
  type Harness,
  type Session,
} from '../integration/harness.js';

let h: Harness;
let alice: Session;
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
  for (const s of [alice, bob, carol, dan]) await h.conn.redis.del(`rl:msg:${s.userId}`);
  await h.conn.redis.del('rl:login-ip:127.0.0.1');
});

const W = (p: string) => `/workspaces/${wid}${p}`;
const cursorOf = async (s: Session, w = wid) => ({
  [w]: (await s.api('GET', `/workspaces/${w}/bootstrap`)).body.eventSeq as number,
});
const channel = async (
  s: Session,
  name: string,
  type: 'public' | 'private',
  members: Session[] = [],
) =>
  (await s.api('POST', W('/channels'), { name, type, memberIds: members.map((m) => m.userId) }))
    .body as {
    id: string;
  };
const post = async (
  s: Session,
  cid: string,
  content: unknown,
  extra: Record<string, unknown> = {},
) => {
  await h.conn.redis.del(`rl:msg:${s.userId}`);
  return (
    await s.api('POST', W(`/channels/${cid}/messages`), {
      clientMsgId: uuidv7(),
      contentJson: typeof content === 'string' ? doc(content) : content,
      ...extra,
    })
  ).body as { id: string; seq: number };
};
const typingFor = (cid: string) => (f: any) =>
  f.t === 'ephemeral' && f.type === 'typing' && f.data.channelId === cid;

describe('PRES-02 입력 중', () => {
  it('PRES-02 입력 중 신호는 그 대화방 멤버에게만 가고, 보낸 사람 자신과 비멤버에게는 가지 않는다', async () => {
    const c = await channel(alice, 'rt2-typing', 'private', [bob]);
    const [a, b, d] = await Promise.all([
      connectWs(h, alice, await cursorOf(alice)),
      connectWs(h, bob, await cursorOf(bob)),
      connectWs(h, dan, await cursorOf(dan)),
    ]);
    a.ws.send(JSON.stringify({ t: 'typing', wid, channelId: c.id, threadRootId: null }));
    const f = await b.waitFor(typingFor(c.id));
    expect(f).toEqual({
      t: 'ephemeral',
      wid,
      type: 'typing',
      data: { channelId: c.id, threadRootId: null, userId: alice.userId },
    });
    await sleep(300);
    expect(a.frames.some(typingFor(c.id))).toBe(false);
    expect(d.frames.some(typingFor(c.id))).toBe(false);
    // 멤버가 아닌 대화방에 보낸 신호는 조용히 버린다
    d.ws.send(JSON.stringify({ t: 'typing', wid, channelId: c.id }));
    await sleep(300);
    expect(b.frames.filter(typingFor(c.id))).toHaveLength(1);
    [a, b, d].forEach((x) => x.close());
  });

  it('PRES-02 스레드 입력창의 입력 중은 루트 ID와 함께 간다', async () => {
    const c = await channel(alice, 'rt2-typing-thread', 'public', [bob]);
    const root = await post(alice, c.id, '루트');
    const [a, b] = await Promise.all([
      connectWs(h, alice, await cursorOf(alice)),
      connectWs(h, bob, await cursorOf(bob)),
    ]);
    a.ws.send(JSON.stringify({ t: 'typing', wid, channelId: c.id, threadRootId: root.id }));
    expect((await b.waitFor(typingFor(c.id))).data.threadRootId).toBe(root.id);
    a.close();
    b.close();
  });

  it('PRES-02 너무 자주 보내면 frame이 typing인 RATE_LIMITED 오류를 받고 연결은 유지된다', async () => {
    const c = await channel(alice, 'rt2-typing-limit', 'public');
    const a = await connectWs(h, alice, await cursorOf(alice));
    // 같은 입력창은 합쳐지므로(3초에 1건) 서로 다른 스레드 입력창으로 보낸다
    for (let i = 0; i < 25; i++)
      a.ws.send(JSON.stringify({ t: 'typing', wid, channelId: c.id, threadRootId: uuidv7() }));
    const e = await a.waitFor((f) => f.t === 'error' && f.code === 'RATE_LIMITED');
    expect(e.frame).toBe('typing');
    expect(a.ws.readyState).toBe(a.ws.OPEN);
    a.close();
  });
});

describe('PRES-01 접속 상태 구독', () => {
  const presenceOf = (uid: string, state?: string) => (f: any) =>
    f.t === 'ephemeral' &&
    f.type === 'presence' &&
    f.data.userId === uid &&
    (!state || f.data.presence === state);

  it('PRES-01 presence.watch하면 지금 상태를 바로 받고, 바뀌면(수동 자리비움 → 활동) 구독자에게만 간다', async () => {
    const target = await login(h, 'erin');
    const t = await connectWs(h, target, await cursorOf(target));
    const [w, other] = await Promise.all([
      connectWs(h, alice, await cursorOf(alice)),
      connectWs(h, bob, await cursorOf(bob)),
    ]);
    w.ws.send(JSON.stringify({ t: 'presence.watch', userIds: [target.userId] }));
    const snap = await w.waitFor(presenceOf(target.userId));
    expect(snap).toEqual({
      t: 'ephemeral',
      wid: null,
      type: 'presence',
      data: { userId: target.userId, presence: 'online' },
    });
    await target.api('PUT', '/me/presence', { manual: 'away' });
    await w.waitFor(presenceOf(target.userId, 'away'));
    await target.api('PUT', '/me/presence', { manual: 'auto' });
    t.ws.send(JSON.stringify({ t: 'focus', state: 'active', wid, channelId: null }));
    await w.waitFor((f) => presenceOf(target.userId, 'online')(f) && f !== snap);
    expect(other.frames.some(presenceOf(target.userId))).toBe(false);
    // 끊겨도 30초 유예 동안은 offline으로 바뀌지 않는다
    t.close();
    await sleep(800);
    expect(w.frames.some(presenceOf(target.userId, 'offline'))).toBe(false);
    w.close();
    other.close();
  });

  it('PRES-01 연결이 없는 사람은 offline, 같은 워크스페이스에 없는 ID는 구독되지 않는다', async () => {
    const w = await connectWs(h, dan, await cursorOf(dan));
    const nobody = uuidv7();
    const offlineUser = await login(h, 'zack');
    w.ws.send(JSON.stringify({ t: 'presence.watch', userIds: [offlineUser.userId, nobody] }));
    expect((await w.waitFor(presenceOf(offlineUser.userId))).data.presence).toBe('offline');
    await sleep(300);
    expect(w.frames.some(presenceOf(nobody))).toBe(false);
    w.ws.send(JSON.stringify({ t: 'presence.watch', userIds: Array(501).fill(nobody) }));
    expect((await w.waitFor((f) => f.t === 'error' && f.code === 'BAD_FRAME')).t).toBe('error');
    w.close();
  });
});

describe('MSG-07 THR-02 MSG-03 MSG-10 WS-03 M2 이벤트 실시간 전달', () => {
  it('MSG-07 THR-02 리액션과 스레드 요약은 대화방 멤버에게 실시간으로 간다', async () => {
    const c = await channel(alice, 'rt2-react', 'private', [bob]);
    const m = await post(alice, c.id, '루트');
    const [b, d] = await Promise.all([
      connectWs(h, bob, await cursorOf(bob)),
      connectWs(h, dan, await cursorOf(dan)),
    ]);
    await alice.api('PUT', W(`/messages/${m.id}/reactions/tada`));
    const r = await b.waitFor((f) => f.type === 'reaction.added' && f.data.messageId === m.id);
    expect(r.data).toMatchObject({ emoji: 'tada', userId: alice.userId, count: 1 });
    await post(alice, c.id, '답글', { threadRootId: m.id });
    const t = await b.waitFor((f) => f.type === 'thread.updated' && f.data.rootId === m.id);
    expect(t.data).toMatchObject({ replyCount: 1, replyParticipantIds: [alice.userId] });
    await sleep(300);
    expect(d.frames.some((f) => f.data?.messageId === m.id || f.data?.rootId === m.id)).toBe(false);
    b.close();
    d.close();
  });

  it('MSG-03 멘션되면 Worker가 처리한 뒤 read_state.updated(멘션 수)와 activity.created가 실시간으로 온다', async () => {
    const c = await channel(alice, 'rt2-mention', 'public', [carol]);
    const b = await connectWs(h, carol, await cursorOf(carol));
    const m = await post(alice, c.id, {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'mention', attrs: { kind: 'user', userId: carol.userId, label: 'carol' } },
          ],
        },
      ],
    });
    const rs = await b.waitFor((f) => f.type === 'read_state.updated' && f.data.channelId === c.id);
    expect(rs.data.mentionCount).toBe(1);
    const act = await b.waitFor((f) => f.type === 'activity.created');
    expect(act.data.activity).toMatchObject({ kind: 'mention', messageId: m.id });
    expect(act.data.unreadCount).toBeGreaterThanOrEqual(1);
    b.close();
  });

  it('MSG-10 임시 저장은 본인의 다른 기기에만 간다', async () => {
    const c = await channel(alice, 'rt2-draft', 'public', [bob]);
    const alice2 = await login(h, 'alice');
    const [a2, b] = await Promise.all([
      connectWs(h, alice2, await cursorOf(alice2)),
      connectWs(h, bob, await cursorOf(bob)),
    ]);
    await alice.api('PUT', W(`/channels/${c.id}/draft`), {
      contentJson: doc('다른 기기에서 이어 쓰기'),
    });
    const f = await a2.waitFor((x) => x.type === 'draft.updated' && x.data.channelId === c.id);
    expect(f.data.draft.contentJson).toEqual(doc('다른 기기에서 이어 쓰기'));
    await sleep(300);
    expect(b.frames.some((x) => x.type === 'draft.updated')).toBe(false);
    a2.close();
    b.close();
  });

  it('WS-03 초대를 수락하면 워크스페이스 멤버에게 member.joined가 간다', async () => {
    const owner = await connectWs(h, alice, await cursorOf(alice, devWid));
    const link = (
      await alice.api('POST', `/workspaces/${devWid}/invite-links`, {
        expiresIn: '1d',
        maxUses: null,
      })
    ).body;
    const newcomer = await login(h, 'yuna');
    expect((await newcomer.api('POST', `/invites/${link.token}/accept`)).status).toBe(200);
    const f = await owner.waitFor((x) => x.type === 'member.joined' && x.wid === devWid);
    expect(f.data.user.id).toBe(newcomer.userId);
    owner.close();
  });
});
