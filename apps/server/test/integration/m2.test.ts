import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expireStatuses, cleanupActivities } from '../../src/jobs/cron.js';
import { Publisher } from '../../src/realtime/publisher/publisher.js';
import { presenceConnKey } from '../../src/realtime/presence/presence.js';
import {
  doc,
  login,
  resetWriteLimits,
  startHarness,
  waitForJobs,
  type Harness,
  type Session,
} from './harness.js';

let h: Harness;
let alice: Session; // sae-a 소유자, weave-dev 소유자
let bob: Session; // sae-a 관리자
let carol: Session;
let dan: Session;
let erin: Session;
let frank: Session;
let wid: string;
let devWid: string;

beforeAll(async () => {
  h = await startHarness();
  [alice, bob, carol, dan, erin, frank] = await Promise.all([
    login(h, 'alice'),
    login(h, 'bob'),
    login(h, 'carol'),
    login(h, 'dan'),
    login(h, 'erin'),
    login(h, 'frank'),
  ]);
  const ws = (await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>;
  wid = ws.find((w) => w.slug === 'sae-a')!.id;
  devWid = ws.find((w) => w.slug === 'weave-dev')!.id;
});
afterAll(async () => h?.close());
beforeEach(async () => {
  if (!h) return;
  await resetWriteLimits(h);
  for (const s of [alice, bob, carol, dan, erin, frank])
    await h.conn.redis.del(`rl:msg:${s.userId}`);
  await h.conn.redis.del('rl:login-ip:127.0.0.1');
});

const W = (p: string) => `/workspaces/${wid}${p}`;
const mention = (userId: string, label = '') => ({
  type: 'mention',
  attrs: { kind: 'user', userId, label },
});
const docOf = (...inline: unknown[]) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: inline }],
});
const text = (t: string) => ({ type: 'text', text: t });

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
  if (r.status !== 201) throw new Error(`channel ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as { id: string };
}
async function post(
  s: Session,
  cid: string,
  content: unknown,
  extra: Record<string, unknown> = {},
) {
  await h.conn.redis.del(`rl:msg:${s.userId}`);
  const contentJson = typeof content === 'string' ? doc(content) : content;
  return s.api('POST', W(`/channels/${cid}/messages`), {
    clientMsgId: uuidv7(),
    contentJson,
    ...extra,
  });
}
const eventSeq = async () =>
  Number(
    (
      await h.conn.pool.query(
        'SELECT last_seq FROM workspace_event_counters WHERE workspace_id = $1',
        [wid],
      )
    ).rows[0].last_seq,
  );
const eventsSince = async (since: number, type: string, audienceId?: string) =>
  (
    await h.conn.pool.query(
      `SELECT audience_kind, audience_id, payload FROM events WHERE workspace_id = $1 AND seq > $2 AND type = $3
         AND ($4::uuid IS NULL OR audience_id = $4) ORDER BY seq`,
      [wid, since, type, audienceId ?? null],
    )
  ).rows as Array<{ audience_kind: string; audience_id: string | null; payload: any }>;
const sidebar = async (s: Session, cid: string) =>
  (await s.api('GET', W('/bootstrap'))).body.channels.find((c: { id: string }) => c.id === cid);

describe('THR-01 ~ THR-05 스레드', () => {
  let cid: string;
  let rootId: string;
  beforeAll(async () => {
    cid = (await channel(alice, 'm2-thread', 'public', [carol, dan])).id;
    rootId = (await post(alice, cid, '스레드 루트')).body.id;
  });

  it('THR-01 답글은 채널 본문에 나오지 않고 답글 목록에 나온다', async () => {
    const r = await post(carol, cid, '첫 답글', { threadRootId: rootId });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ threadRootId: rootId, alsoSendToChannel: false, reactions: [] });
    const timeline = (await alice.api('GET', W(`/channels/${cid}/messages`))).body.messages;
    expect(timeline.map((m: { id: string }) => m.id)).not.toContain(r.body.id);
    const replies = (await alice.api('GET', W(`/messages/${rootId}/replies`))).body;
    expect(replies.root.id).toBe(rootId);
    expect(replies.replies.map((m: { id: string }) => m.id)).toEqual([r.body.id]);
    expect(replies.follow).toEqual({ rootId, following: true, lastReadReplySeq: 0 });
  });

  it('THR-01 답글에는 다시 스레드를 달 수 없고, 다른 대화방의 루트·없는 루트는 404, 채널에도 보내기는 답글에만', async () => {
    const reply = (await post(carol, cid, '답글', { threadRootId: rootId })).body;
    const nested = await post(dan, cid, '답글의 답글', { threadRootId: reply.id });
    expect(nested.status).toBe(400);
    expect(nested.body.error.code).toBe('THREAD_NESTING_NOT_ALLOWED');
    const other = await channel(alice, 'm2-thread-other', 'public', [carol]);
    expect((await post(carol, other.id, 'x', { threadRootId: rootId })).status).toBe(404);
    expect((await post(carol, cid, 'x', { threadRootId: uuidv7() })).status).toBe(404);
    expect((await post(carol, cid, 'x', { alsoSendToChannel: true })).status).toBe(400);
  });

  it('THR-01 ADM-03 비공개 채널의 스레드는 멤버가 아니면 404', async () => {
    const priv = await channel(alice, 'm2-thread-private', 'private', [carol]);
    const root = (await post(alice, priv.id, '비공개 루트')).body;
    expect((await dan.api('GET', W(`/messages/${root.id}/replies`))).status).toBe(404);
    expect((await post(dan, priv.id, 'x', { threadRootId: root.id })).status).toBe(404);
    expect((await dan.api('PUT', W(`/threads/${root.id}/follow`))).status).toBe(404);
    expect((await dan.api('POST', W(`/threads/${root.id}/read`), { seq: 1 })).status).toBe(404);
  });

  it('THR-02 답글이 생기면 루트 요약(답글 수·참여자 최대 5명·마지막 답글)이 갱신되고 thread.updated가 남는다', async () => {
    const c = await channel(alice, 'm2-summary', 'public', [carol, dan, erin, frank, bob]);
    const root = (await post(alice, c.id, '요약 루트')).body;
    const since = await eventSeq();
    for (const s of [carol, dan, erin, frank, bob, carol])
      await post(s, c.id, `${s.userId} 답글`, { threadRootId: root.id });
    const r = (await alice.api('GET', W(`/messages/${root.id}`))).body;
    expect(r.replyCount).toBe(6);
    // 최근 참여자 5명, 오래된 → 최근. carol이 마지막에 다시 써서 맨 뒤로 간다
    expect(r.replyParticipantIds).toEqual([
      dan.userId,
      erin.userId,
      frank.userId,
      bob.userId,
      carol.userId,
    ]);
    expect(r.lastReplyAt).not.toBeNull();
    const evs = await eventsSince(since, 'thread.updated');
    expect(evs).toHaveLength(6);
    expect(evs[0]!).toMatchObject({ audience_kind: 'channel', audience_id: c.id });
    expect(evs.at(-1)!.payload).toMatchObject({
      rootId: root.id,
      replyCount: 6,
      lastReplySeq: r.lastReplySeq,
    });
  });

  it('THR-03 채널에도 보낸 답글은 채널 본문에 나오고 안 읽음이 된다. 스레드에만 단 답글은 채널 안 읽음·보낸 사람 읽음 위치와 무관하다', async () => {
    const c = await channel(alice, 'm2-also-send', 'public', [carol]);
    const root = (await post(alice, c.id, '루트')).body;
    await carol.api('POST', W(`/channels/${c.id}/read`), { seq: root.seq });
    const unreadRoot = (await post(alice, c.id, '안 읽은 루트')).body;
    const quiet = await post(alice, c.id, '스레드에만', { threadRootId: root.id });
    expect((await sidebar(carol, c.id)).lastUnreadSeq).toBe(unreadRoot.seq);
    // carol이 스레드에만 답글을 써도 채널의 안 읽은 루트는 그대로 안 읽음
    await post(carol, c.id, '나도 스레드에만', { threadRootId: root.id });
    expect((await sidebar(carol, c.id)).lastReadSeq).toBe(root.seq);
    const loud = (
      await post(alice, c.id, '채널에도', { threadRootId: root.id, alsoSendToChannel: true })
    ).body;
    expect(loud.alsoSendToChannel).toBe(true);
    const timeline = (await carol.api('GET', W(`/channels/${c.id}/messages`))).body.messages.map(
      (m: { id: string }) => m.id,
    );
    expect(timeline).toContain(loud.id);
    expect(timeline).not.toContain(quiet.body.id);
    expect(await sidebar(carol, c.id)).toMatchObject({ lastUnreadSeq: loud.seq, hasUnread: true });
  });

  it('THR-04 루트 작성자·답글 작성자·스레드에서 멘션된 멤버는 자동 팔로우된다', async () => {
    const c = await channel(alice, 'm2-follow', 'public', [carol, dan, erin]);
    const root = (await post(alice, c.id, '팔로우 루트')).body;
    await post(carol, c.id, docOf(text('확인 '), mention(dan.userId, 'dan')), {
      threadRootId: root.id,
    });
    const { rows } = await h.conn.pool.query(
      'SELECT user_id, following FROM thread_followers WHERE thread_root_id = $1 ORDER BY user_id',
      [root.id],
    );
    expect(rows.map((r) => r.user_id).sort()).toEqual(
      [alice.userId, carol.userId, dan.userId].sort(),
    );
    expect(rows.every((r) => r.following)).toBe(true);
    // 멘션되지 않은 멤버(erin)는 팔로우되지 않는다
    expect((await erin.api('GET', W(`/messages/${root.id}/replies`))).body.follow.following).toBe(
      false,
    );
  });

  it('THR-04 직접 해제하면 행을 남겨서 다시 답글이 와도 자동 팔로우되지 않는다. 다시 팔로우할 수 있다', async () => {
    const c = await channel(alice, 'm2-unfollow', 'public', [carol]);
    const root = (await post(alice, c.id, '루트')).body;
    await post(carol, c.id, '답글', { threadRootId: root.id });
    const since = await eventSeq();
    const off = await alice.api('DELETE', W(`/threads/${root.id}/follow`));
    expect(off.status).toBe(200);
    expect(off.body.following).toBe(false);
    await post(carol, c.id, '또 답글', { threadRootId: root.id });
    expect((await alice.api('GET', W(`/messages/${root.id}/replies`))).body.follow.following).toBe(
      false,
    );
    const on = await alice.api('PUT', W(`/threads/${root.id}/follow`));
    expect(on.body.following).toBe(true);
    const evs = await eventsSince(since, 'thread_follow.updated', alice.userId);
    expect(evs.map((e) => e.payload.following)).toEqual([false, true]);
  });

  it('THR-04 공개 채널이라도 참여하지 않았으면 팔로우할 수 없다 (403)', async () => {
    const c = await channel(alice, 'm2-follow-public', 'public');
    const root = (await post(alice, c.id, '루트')).body;
    expect((await dan.api('PUT', W(`/threads/${root.id}/follow`))).status).toBe(403);
  });

  it('THR-05 팔로우한 스레드를 최근 답글순으로 모으고, 안 읽음·최근 답글 3개·안 읽은 수를 준다. 읽으면 줄어든다', async () => {
    const c = await channel(carol, 'm2-thread-list', 'public', [erin]);
    const older = (await post(erin, c.id, '오래된 루트')).body;
    const newer = (await post(erin, c.id, '새 루트')).body;
    await post(carol, c.id, '오래된 쪽 답글', { threadRootId: older.id });
    for (let i = 0; i < 4; i++)
      await post(carol, c.id, `새 쪽 답글 ${i}`, { threadRootId: newer.id });
    const before = (await erin.api('GET', W('/bootstrap'))).body.threads.unreadCount;
    const list = (await erin.api('GET', W('/threads?limit=2'))).body;
    expect(list.threads.map((t: { root: { id: string } }) => t.root.id)).toEqual([
      newer.id,
      older.id,
    ]);
    expect(list.threads[0].hasUnread).toBe(true);
    expect(
      list.threads[0].latestReplies.map((m: { contentText: string }) => m.contentText),
    ).toEqual(['새 쪽 답글 1', '새 쪽 답글 2', '새 쪽 답글 3']);
    expect(list.unreadCount).toBe(before);
    const since = await eventSeq();
    const lastSeq = (await erin.api('GET', W(`/messages/${newer.id}`))).body.lastReplySeq;
    const r = await erin.api('POST', W(`/threads/${newer.id}/read`), { seq: lastSeq });
    expect(r.body).toMatchObject({ rootId: newer.id, channelId: c.id, lastReadReplySeq: lastSeq });
    expect(r.body.unreadThreadCount).toBe(before - 1);
    expect((await erin.api('GET', W('/bootstrap'))).body.threads.unreadCount).toBe(before - 1);
    expect(await eventsSince(since, 'thread_read.updated', erin.userId)).toHaveLength(1);
    // 커서로 다음 페이지
    if (list.nextCursor)
      expect((await erin.api('GET', W(`/threads?limit=2&cursor=${list.nextCursor}`))).status).toBe(
        200,
      );
  });

  it('MSG-06 답글이 있는 루트를 지우면 placeholder로 남고 스레드는 계속 열린다. 답글을 지우면 요약이 다시 계산된다', async () => {
    const c = await channel(alice, 'm2-delete-root', 'public', [carol]);
    const root = (await post(alice, c.id, '지울 루트')).body;
    const r1 = (await post(carol, c.id, '답글1', { threadRootId: root.id })).body;
    const r2 = (await post(carol, c.id, '답글2', { threadRootId: root.id })).body;
    const since = await eventSeq();
    expect((await alice.api('DELETE', W(`/messages/${root.id}`))).status).toBe(204);
    const [del] = await eventsSince(since, 'message.deleted');
    expect(del!.payload.hard).toBe(false);
    const timeline = (await carol.api('GET', W(`/channels/${c.id}/messages`))).body.messages;
    expect(timeline.find((m: { id: string }) => m.id === root.id)).toMatchObject({
      contentJson: null,
    });
    const thread = (await carol.api('GET', W(`/messages/${root.id}/replies`))).body;
    expect(thread.replies.map((m: { id: string }) => m.id)).toEqual([r1.id, r2.id]);
    await carol.api('DELETE', W(`/messages/${r2.id}`));
    const after = (await carol.api('GET', W(`/messages/${root.id}`))).body;
    expect(after).toMatchObject({ replyCount: 1, lastReplySeq: r1.seq });
  });
});

describe('MSG-07 리액션', () => {
  let cid: string;
  let mid: string;
  beforeAll(async () => {
    cid = (await channel(alice, 'm2-reactions', 'public', [carol, dan])).id;
    mid = (await post(alice, cid, '리액션 대상')).body.id;
  });
  const R = (s: Session, m: string, emoji: string, method: 'PUT' | 'DELETE' = 'PUT') =>
    s.api(method, W(`/messages/${m}/reactions/${encodeURIComponent(emoji)}`));

  it('MSG-07 추가·취소는 멱등이고 총 개수를 돌려주며, 목록 응답에 요약(앞 10명, 내가 눌렀는지)이 붙는다', async () => {
    const since = await eventSeq();
    expect((await R(carol, mid, 'thumbsup')).body).toEqual({
      messageId: mid,
      emoji: 'thumbsup',
      count: 1,
      reactedByMe: true,
    });
    expect((await R(carol, mid, 'thumbsup')).body.count).toBe(1); // 다시 눌러도 그대로
    expect((await R(dan, mid, 'thumbsup')).body.count).toBe(2);
    await R(dan, mid, 'thumbsup::skin-tone-3');
    const list = (await carol.api('GET', W(`/channels/${cid}/messages`))).body.messages;
    const m = list.find((x: { id: string }) => x.id === mid);
    expect(m.reactions).toEqual([
      { emoji: 'thumbsup', count: 2, userIds: [carol.userId, dan.userId], reactedByMe: true },
      { emoji: 'thumbsup::skin-tone-3', count: 1, userIds: [dan.userId], reactedByMe: false },
    ]);
    expect((await R(carol, mid, 'thumbsup', 'DELETE')).body).toEqual({
      messageId: mid,
      emoji: 'thumbsup',
      count: 1,
      reactedByMe: false,
    });
    expect((await R(carol, mid, 'thumbsup', 'DELETE')).body.count).toBe(1);
    const added = await eventsSince(since, 'reaction.added');
    const removed = await eventsSince(since, 'reaction.removed');
    expect(added).toHaveLength(3);
    expect(removed).toHaveLength(1);
    expect(added[0]!).toMatchObject({ audience_kind: 'channel', audience_id: cid });
    expect(added[1]!.payload).toMatchObject({
      messageId: mid,
      channelId: cid,
      threadRootId: null,
      emoji: 'thumbsup',
      userId: dan.userId,
      count: 2,
    });
  });

  it('MSG-07 메시지 하나에 이모지 종류는 50개까지 (이미 있는 종류는 계속 누를 수 있다)', async () => {
    const m = (await post(alice, cid, '종류 상한')).body;
    await h.conn.pool.query(
      `INSERT INTO reactions (message_id, emoji, user_id, workspace_id)
       SELECT $1, 'e' || g, $2, $3 FROM generate_series(1, 50) g`,
      [m.id, alice.userId, wid],
    );
    const over = await R(carol, m.id, 'tada');
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('REACTION_LIMIT_REACHED');
    expect((await R(carol, m.id, 'e7')).status).toBe(200);
  });

  it('MSG-07 누른 사람 목록은 누른 순서로 페이지를 나눠 준다', async () => {
    const m = (await post(alice, cid, '누른 사람')).body;
    for (const s of [carol, dan, alice]) await R(s, m.id, 'eyes');
    const p1 = (await alice.api('GET', W(`/messages/${m.id}/reactions/eyes/users?limit=2`))).body;
    expect(p1).toMatchObject({ userIds: [carol.userId, dan.userId], total: 3 });
    const p2 = (
      await alice.api(
        'GET',
        W(`/messages/${m.id}/reactions/eyes/users?limit=2&cursor=${p1.nextCursor}`),
      )
    ).body;
    expect(p2).toMatchObject({ userIds: [alice.userId], total: 3, nextCursor: null });
  });

  it('MSG-07 ADM-03 잘못된 이모지 이름은 400, 참여하지 않은 공개 채널은 403, 비공개 채널 비멤버는 404', async () => {
    expect((await R(carol, mid, 'Not Valid')).status).toBe(400);
    expect((await R(carol, mid, '<script>')).status).toBe(400);
    const pub = await channel(alice, 'm2-react-public', 'public');
    const pm = (await post(alice, pub.id, '미리보기')).body;
    expect((await R(erin, pm.id, 'heart')).status).toBe(403);
    const priv = await channel(alice, 'm2-react-private', 'private');
    const sm = (await post(alice, priv.id, '비밀')).body;
    expect((await R(erin, sm.id, 'heart')).status).toBe(404);
    expect((await erin.api('GET', W(`/messages/${sm.id}/reactions/heart/users`))).status).toBe(404);
  });

  it('MSG-07 ADM-04 리액션은 사용자별로 10초에 30번까지', async () => {
    const m = (await post(alice, cid, '한도')).body;
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++)
      statuses.push((await R(frank, m.id, 'fire', i % 2 ? 'DELETE' : 'PUT')).status);
    expect(statuses[30]).toBe(429);
  });
});

describe('MSG-03 MSG-04 MSG-05 멘션 → 뱃지·Activity (Worker)', () => {
  let cid: string;
  beforeAll(async () => {
    cid = (await channel(alice, 'm2-mentions', 'public', [carol, dan, erin])).id;
  });
  const inbox = async (uid: string, mid: string) =>
    (
      await h.conn.pool.query(
        'SELECT * FROM mention_inbox WHERE user_id = $1 AND message_id = $2',
        [uid, mid],
      )
    ).rows;
  const acts = async (uid: string, mid: string) =>
    (
      await h.conn.pool.query('SELECT * FROM activities WHERE user_id = $1 AND message_id = $2', [
        uid,
        mid,
      ])
    ).rows;

  it('MSG-03 멘션을 저장하고, 커밋 후 Worker가 멤버의 뱃지·Activity를 기록하고 read_state.updated로 멘션 수를 알린다', async () => {
    const since = await eventSeq();
    const m = (await post(alice, cid, docOf(mention(carol.userId, 'carol'), text(' 확인 부탁'))))
      .body;
    const { rows } = await h.conn.pool.query(
      'SELECT kind, user_id, workspace_id FROM message_mentions WHERE message_id = $1',
      [m.id],
    );
    expect(rows).toEqual([{ kind: 'user', user_id: carol.userId, workspace_id: wid }]);
    await waitForJobs(h);
    expect(await inbox(carol.userId, m.id)).toHaveLength(1);
    const [a] = await acts(carol.userId, m.id);
    expect(a).toMatchObject({
      kind: 'mention',
      actor_id: alice.userId,
      channel_id: cid,
      actor_count: 1,
    });
    const rs = await eventsSince(since, 'read_state.updated', carol.userId);
    expect(rs.at(-1)!.payload).toMatchObject({ channelId: cid, mentionCount: 1 });
    expect(
      (await eventsSince(since, 'activity.created', carol.userId))[0]!.payload.activity,
    ).toMatchObject({
      kind: 'mention',
      messageId: m.id,
      actorIds: [alice.userId],
    });
    expect((await sidebar(carol, cid)).mentionCount).toBe(1);
    // 멘션하지 않은 멤버에게는 없다
    expect(await inbox(dan.userId, m.id)).toHaveLength(0);
  });

  it('MSG-03 대화방 멤버가 아닌 사람을 멘션하면 멘션은 저장하되 알리지 않는다', async () => {
    const m = (await post(alice, cid, docOf(mention(frank.userId, 'frank')))).body;
    await waitForJobs(h);
    const { rows } = await h.conn.pool.query(
      'SELECT user_id FROM message_mentions WHERE message_id = $1',
      [m.id],
    );
    expect(rows.map((r) => r.user_id)).toEqual([frank.userId]);
    expect(await inbox(frank.userId, m.id)).toHaveLength(0);
    expect(await acts(frank.userId, m.id)).toHaveLength(0);
  });

  it('MSG-03 @channel은 보낸 사람을 뺀 멤버 전원, @here는 지금 온라인인 멤버만(자리비움 제외)', async () => {
    const all = (await post(alice, cid, docOf({ type: 'mention', attrs: { kind: 'channel' } })))
      .body;
    await waitForJobs(h);
    for (const s of [carol, dan, erin])
      expect((await acts(s.userId, all.id))[0]).toMatchObject({ kind: 'channel_mention' });
    expect(await acts(alice.userId, all.id)).toHaveLength(0);

    // dan: 온라인(방금 활동), erin: 연결은 있지만 11분 동안 활동 없음(away), carol: 연결 없음(offline)
    const now = Date.now();
    const entry = (lastActiveAt: number) =>
      JSON.stringify({
        clientType: 'web',
        state: 'active',
        focusWid: null,
        focusChannelId: null,
        lastActiveAt,
        seenAt: now,
      });
    await h.conn.redis.hset(presenceConnKey(dan.userId), 'c1', entry(now));
    await h.conn.redis.hset(presenceConnKey(erin.userId), 'c2', entry(now - 11 * 60_000));
    const here = (await post(alice, cid, docOf({ type: 'mention', attrs: { kind: 'here' } }))).body;
    await waitForJobs(h);
    expect((await acts(dan.userId, here.id))[0]).toMatchObject({ kind: 'channel_mention' });
    expect(await acts(erin.userId, here.id)).toHaveLength(0);
    expect(await acts(carol.userId, here.id)).toHaveLength(0);
    await h.conn.redis.del(presenceConnKey(dan.userId), presenceConnKey(erin.userId));
  });

  it('MSG-05 편집에서 새로 추가된 멘션에만 알린다', async () => {
    const m = (await post(alice, cid, docOf(mention(carol.userId, 'carol')))).body;
    await waitForJobs(h);
    await alice.api('PATCH', W(`/messages/${m.id}`), {
      contentJson: docOf(mention(carol.userId, 'carol'), text(' '), mention(dan.userId, 'dan')),
    });
    await waitForJobs(h);
    expect(await acts(carol.userId, m.id)).toHaveLength(1); // 원래 있던 멘션은 다시 알리지 않는다
    expect(await acts(dan.userId, m.id)).toHaveLength(1);
    const { rows } = await h.conn.pool.query(
      'SELECT user_id FROM message_mentions WHERE message_id = $1 ORDER BY user_id',
      [m.id],
    );
    expect(rows.map((r) => r.user_id).sort()).toEqual([carol.userId, dan.userId].sort());
  });

  it('MSG-03 DM은 모든 메시지를 받는 사람의 뱃지(mention_inbox)에 센다', async () => {
    const dm = (await alice.api('POST', W('/conversations/dm'), { userIds: [frank.userId] })).body;
    const m = (await post(alice, dm.id, 'DM 메시지')).body;
    await waitForJobs(h);
    expect(await inbox(frank.userId, m.id)).toHaveLength(1);
    expect((await sidebar(frank, dm.id)).mentionCount).toBeGreaterThanOrEqual(1);
    expect(await inbox(alice.userId, m.id)).toHaveLength(0);
  });

  it('MSG-04 채널 링크·이모지 노드가 있는 메시지를 보내고 그대로 받는다', async () => {
    const r = await post(
      alice,
      cid,
      docOf(
        { type: 'channelLink', attrs: { channelId: cid, label: 'm2-mentions' } },
        { type: 'emoji', attrs: { name: 'tada' } },
      ),
    );
    expect(r.status).toBe(201);
    expect(r.body.contentText).toBe('#m2-mentions:tada:');
    expect(r.body.contentJson.content[0].content[0]).toEqual({
      type: 'channelLink',
      attrs: { channelId: cid, label: 'm2-mentions' },
    });
  });

  it('THR-04 팔로우한 스레드에 답글이 오면 팔로워에게 thread_reply Activity가 생긴다 (보낸 사람 제외)', async () => {
    const root = (await post(carol, cid, '스레드 알림 루트')).body;
    const reply = (await post(dan, cid, '답글', { threadRootId: root.id })).body;
    await waitForJobs(h);
    expect((await acts(carol.userId, reply.id))[0]).toMatchObject({
      kind: 'thread_reply',
      thread_root_id: root.id,
    });
    expect(await acts(dan.userId, reply.id)).toHaveLength(0);
  });
});

describe('NOTI-02 Activity', () => {
  let cid: string;
  beforeAll(async () => {
    cid = (await channel(bob, 'm2-activity', 'public', [carol, dan, erin, frank])).id;
  });

  it('NOTI-02 내 메시지에 1시간 안에 생긴 같은 리액션은 한 항목으로 묶는다 (사람 수·앞쪽 사람들)', async () => {
    const m = (await post(frank, cid, '리액션 받을 메시지')).body;
    for (const s of [carol, dan, erin]) await s.api('PUT', W(`/messages/${m.id}/reactions/heart`));
    await bob.api('PUT', W(`/messages/${m.id}/reactions/fire`));
    await frank.api('PUT', W(`/messages/${m.id}/reactions/heart`)); // 자기 리액션은 알리지 않는다
    await waitForJobs(h);
    const list = (await frank.api('GET', W('/activity?filter=reactions'))).body;
    const mine = list.items.filter((a: { messageId: string }) => a.messageId === m.id);
    expect(mine).toHaveLength(2);
    const heart = mine.find((a: { emoji: string }) => a.emoji === 'heart');
    expect(heart).toMatchObject({
      kind: 'reaction',
      actorCount: 3,
      actorIds: [carol.userId, dan.userId, erin.userId],
      readAt: null,
    });
    expect(heart.message.id).toBe(m.id);
  });

  it('NOTI-02 필터(전체·멘션·리액션·스레드), 최신순, 커서', async () => {
    const m1 = (await post(bob, cid, docOf(mention(erin.userId, 'erin')))).body;
    const root = (await post(erin, cid, '루트')).body;
    const reply = (await post(bob, cid, '답글', { threadRootId: root.id })).body;
    await waitForJobs(h);
    const all = (await erin.api('GET', W('/activity?filter=all&limit=2'))).body;
    expect(all.items.map((a: { messageId: string }) => a.messageId)).toEqual([reply.id, m1.id]);
    expect(all.nextCursor).not.toBeNull();
    const mentions = (await erin.api('GET', W('/activity?filter=mentions'))).body.items;
    expect(
      mentions.every((a: { kind: string }) => a.kind === 'mention' || a.kind === 'channel_mention'),
    ).toBe(true);
    const threads = (await erin.api('GET', W('/activity?filter=threads'))).body.items;
    expect(threads[0]).toMatchObject({ kind: 'thread_reply', threadRootId: root.id });
    expect((await erin.api('GET', W('/activity?filter=bogus'))).status).toBe(400);
  });

  it('NOTI-02 항목 읽음·전부 읽음은 안 읽은 수를 줄이고 activity.read를 남긴다. bootstrap에도 반영된다', async () => {
    await post(bob, cid, docOf(mention(dan.userId, 'dan')));
    await waitForJobs(h);
    const list = (await dan.api('GET', W('/activity'))).body;
    expect(list.unreadCount).toBeGreaterThan(0);
    expect((await dan.api('GET', W('/bootstrap'))).body.activity.unreadCount).toBe(
      list.unreadCount,
    );
    const since = await eventSeq();
    const one = await dan.api('POST', W('/activity/read'), { ids: [list.items[0].id] });
    expect(one.body).toEqual({ ids: [list.items[0].id], unreadCount: list.unreadCount - 1 });
    const all = await dan.api('POST', W('/activity/read'), { all: true });
    expect(all.body).toEqual({ ids: null, unreadCount: 0 });
    expect(await eventsSince(since, 'activity.read', dan.userId)).toHaveLength(2);
    expect((await dan.api('POST', W('/activity/read'), {})).status).toBe(400);
  });

  it('NOTI-02 ADM-03 나간 비공개 채널의 Activity는 목록에서 빠진다', async () => {
    const priv = await channel(bob, 'm2-activity-private', 'private', [carol]);
    const m = (await post(bob, priv.id, docOf(mention(carol.userId, 'carol')))).body;
    await waitForJobs(h);
    const has = async () =>
      (await carol.api('GET', W('/activity?limit=100'))).body.items.some(
        (a: { messageId: string }) => a.messageId === m.id,
      );
    expect(await has()).toBe(true);
    await carol.api('DELETE', W(`/channels/${priv.id}/members/${carol.userId}`));
    expect(await has()).toBe(false);
  });

  it('NOTI-02 90일이 지난 Activity는 정리 작업이 지운다', async () => {
    const m = (await post(bob, cid, docOf(mention(frank.userId, 'frank')))).body;
    await waitForJobs(h);
    await h.conn.pool.query(
      `UPDATE activities SET created_at = now() - interval '91 days' WHERE message_id = $1`,
      [m.id],
    );
    expect(await cleanupActivities(h.conn.db)).toBeGreaterThanOrEqual(1);
    const { rows } = await h.conn.pool.query('SELECT 1 FROM activities WHERE message_id = $1', [
      m.id,
    ]);
    expect(rows).toHaveLength(0);
  });
});

describe('MSG-10 임시 저장', () => {
  let cid: string;
  beforeAll(async () => {
    cid = (await channel(alice, 'm2-drafts', 'public', [carol])).id;
  });

  it('MSG-10 대화방·스레드 입력창을 따로 저장하고, bootstrap에 담기며 draft.updated가 본인에게 간다', async () => {
    const root = (await post(alice, cid, '루트')).body;
    const since = await eventSeq();
    const a = await carol.api('PUT', W(`/channels/${cid}/draft`), { contentJson: doc('작성 중') });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ channelId: cid, threadRootId: null });
    await carol.api('PUT', W(`/channels/${cid}/draft`), {
      threadRootId: root.id,
      contentJson: doc('스레드 작성 중'),
    });
    await carol.api('PUT', W(`/channels/${cid}/draft`), { contentJson: doc('작성 중 (수정)') });
    const drafts = (await carol.api('GET', W('/bootstrap'))).body.drafts.filter(
      (d: { channelId: string }) => d.channelId === cid,
    );
    expect(drafts).toHaveLength(2);
    expect(
      drafts.find((d: { threadRootId: string | null }) => !d.threadRootId).contentJson,
    ).toEqual(doc('작성 중 (수정)'));
    const evs = await eventsSince(since, 'draft.updated', carol.userId);
    expect(evs).toHaveLength(3);
    expect(evs[0]!.audience_kind).toBe('user');
  });

  it('MSG-10 메시지를 보내면 그 입력창의 임시 저장만 지워지고 draft.updated(null)가 간다', async () => {
    const root = (await post(alice, cid, '루트2')).body;
    await carol.api('PUT', W(`/channels/${cid}/draft`), { contentJson: doc('채널 임시') });
    await carol.api('PUT', W(`/channels/${cid}/draft`), {
      threadRootId: root.id,
      contentJson: doc('스레드 임시'),
    });
    const since = await eventSeq();
    await post(carol, cid, '스레드 답글 보냄', { threadRootId: root.id });
    const [ev] = await eventsSince(since, 'draft.updated', carol.userId);
    expect(ev!.payload).toEqual({ channelId: cid, threadRootId: root.id, draft: null });
    const drafts = (await carol.api('GET', W('/bootstrap'))).body.drafts.filter(
      (d: { channelId: string; threadRootId: string | null }) =>
        d.channelId === cid && (d.threadRootId === null || d.threadRootId === root.id),
    );
    expect(drafts.map((d: { threadRootId: string | null }) => d.threadRootId)).toEqual([null]);
    expect((await carol.api('DELETE', W(`/channels/${cid}/draft`))).status).toBe(204);
    expect(
      (await carol.api('GET', W('/bootstrap'))).body.drafts.filter(
        (d: { channelId: string; threadRootId: string | null }) =>
          d.channelId === cid && !d.threadRootId,
      ),
    ).toEqual([]);
  });

  it('MSG-10 ADM-03 참여하지 않은 대화방은 403(공개)·404(비공개), 문서 계약을 어기면 400', async () => {
    const pub = await channel(alice, 'm2-drafts-pub', 'public');
    const priv = await channel(alice, 'm2-drafts-priv', 'private');
    expect(
      (await dan.api('PUT', W(`/channels/${pub.id}/draft`), { contentJson: doc('x') })).status,
    ).toBe(403);
    expect(
      (await dan.api('PUT', W(`/channels/${priv.id}/draft`), { contentJson: doc('x') })).status,
    ).toBe(404);
    expect(
      (
        await carol.api('PUT', W(`/channels/${cid}/draft`), {
          contentJson: { type: 'doc', content: [{ type: 'html' }] },
        })
      ).status,
    ).toBe(400);
  });
});

describe('PRES-01 PRES-03 상태 · 자리비움', () => {
  it('PRES-03 상태 메시지를 설정하면 user.updated가 워크스페이스에 가고, 지난 시각은 400, 지우면 비워진다', async () => {
    const since = await eventSeq();
    const until = new Date(Date.now() + 3600_000).toISOString();
    const r = await erin.api('PUT', '/me/status', {
      emoji: 'palm_tree',
      text: '휴가 중',
      expiresAt: until,
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      statusEmoji: 'palm_tree',
      statusText: '휴가 중',
      statusExpiresAt: until,
    });
    const [ev] = await eventsSince(since, 'user.updated');
    expect(ev!.payload.user).toMatchObject({ id: erin.userId, statusEmoji: 'palm_tree' });
    expect(
      (
        await erin.api('PUT', '/me/status', {
          emoji: null,
          text: 'x',
          expiresAt: new Date(Date.now() - 1000).toISOString(),
        })
      ).status,
    ).toBe(400);
    expect(
      (await erin.api('PUT', '/me/status', { emoji: '🌴', text: '', expiresAt: null })).status,
    ).toBe(400);
    expect((await erin.api('DELETE', '/me/status')).body).toMatchObject({
      statusEmoji: null,
      statusText: null,
      statusExpiresAt: null,
    });
  });

  it('PRES-03 만료된 상태는 정리 작업이 지우고 user.updated를 낸다', async () => {
    await frank.api('PUT', '/me/status', {
      emoji: 'bus',
      text: '이동 중',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    await h.conn.pool.query(
      `UPDATE users SET status_expires_at = now() - interval '1 second' WHERE id = $1`,
      [frank.userId],
    );
    const since = await eventSeq();
    expect(await expireStatuses(new Publisher(h.conn.db, h.conn))).toBeGreaterThanOrEqual(1);
    const me = (await frank.api('GET', '/me')).body;
    expect(me).toMatchObject({ statusEmoji: null, statusText: null });
    expect(
      (await eventsSince(since, 'user.updated')).some((e) => e.payload.user.id === frank.userId),
    ).toBe(true);
  });

  it('PRES-01 수동 자리비움을 설정·해제하고 bootstrap에 반영된다', async () => {
    const r = await dan.api('PUT', '/me/presence', { manual: 'away' });
    expect(r.body).toMatchObject({ userId: dan.userId, manualAway: true });
    expect((await dan.api('GET', W('/bootstrap'))).body.me.manualAway).toBe(true);
    const back = await dan.api('PUT', '/me/presence', { manual: 'auto' });
    expect(back.body.manualAway).toBe(false);
    expect((await dan.api('PUT', '/me/presence', { manual: 'busy' })).status).toBe(400);
  });
});

describe('SRCH-03 빠른 전환기', () => {
  it('SRCH-03 공개 채널(참여 안 해도)·내 비공개 채널·사람을 찾고, 비멤버의 비공개 채널은 빠진다', async () => {
    await channel(alice, 'qs-공개채널', 'public');
    await channel(alice, 'qs-비밀채널', 'private');
    const forDan = (await dan.api('GET', W('/quick-switch?q=qs-'))).body.items;
    const names = forDan
      .filter((i: { kind: string }) => i.kind === 'channel')
      .map((i: { channel: { name: string } }) => i.channel.name);
    expect(names).toContain('qs-공개채널');
    expect(names).not.toContain('qs-비밀채널');
    expect(
      forDan.find((i: { channel?: { name: string } }) => i.channel?.name === 'qs-공개채널').joined,
    ).toBe(false);
    const forAlice = (await alice.api('GET', W('/quick-switch?q=qs-'))).body.items;
    expect(forAlice.map((i: { channel?: { name: string } }) => i.channel?.name)).toContain(
      'qs-비밀채널',
    );
    const dm = (await alice.api('POST', W('/conversations/dm'), { userIds: [carol.userId] })).body;
    const people = (await alice.api('GET', W('/quick-switch?q=carol'))).body.items.filter(
      (i: { kind: string }) => i.kind === 'user',
    );
    expect(people[0]).toMatchObject({ user: { id: carol.userId }, dmChannelId: dm.id });
    expect((await alice.api('GET', W('/quick-switch?q='))).status).toBe(400);
    expect((await alice.api('GET', `/workspaces/${uuidv7()}/quick-switch?q=a`)).status).toBe(404);
  });
});

describe('WS-03 초대', () => {
  const D = (p: string) => `/workspaces/${devWid}${p}`;
  let mia: Session;
  let noah: Session;
  let grace: Session; // weave-dev 일반 멤버
  beforeAll(async () => {
    [mia, noah, grace] = await Promise.all([login(h, 'mia'), login(h, 'noah'), login(h, 'grace')]);
  });
  const tokenFromMail = (email: string) => {
    const m = [...h.mail.sent].reverse().find((x) => x.to === email);
    return m?.text.match(/\/invite\/([A-Za-z0-9_-]+)/)?.[1];
  };

  it('WS-03 이메일 초대: 이미 멤버는 건너뛰고, Worker가 7일 유효 링크를 메일로 보낸다. 받은 계정이 수락하면 #general에 들어가고 member.joined가 간다', async () => {
    const r = await alice.api('POST', D('/invites'), {
      emails: ['MIA@sae-a.test', 'bob@sae-a.test', 'mia@sae-a.test'],
    });
    expect(r.status).toBe(200);
    expect(r.body.invites.map((i: { email: string }) => i.email)).toEqual(['mia@sae-a.test']);
    expect(r.body.skipped).toEqual([{ email: 'bob@sae-a.test', reason: 'already_member' }]);
    const days = (new Date(r.body.invites[0].expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    await waitForJobs(h);
    const token = tokenFromMail('mia@sae-a.test');
    expect(token).toBeDefined();
    const { rows } = await h.conn.pool.query(
      'SELECT token_hash FROM workspace_invites WHERE email = $1',
      ['mia@sae-a.test'],
    );
    expect(rows[0].token_hash).not.toBe(token); // 원문은 저장하지 않는다

    const preview = await mia.api('GET', `/invites/${token}`);
    expect(preview.body).toMatchObject({
      kind: 'email',
      email: 'mia@sae-a.test',
      alreadyMember: false,
      workspace: { slug: 'weave-dev' },
    });
    // 다른 계정은 이메일 초대를 수락할 수 없다
    const wrong = await noah.api('POST', `/invites/${token}/accept`);
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.code).toBe('INVITE_EMAIL_MISMATCH');
    const since = Number(
      (
        await h.conn.pool.query(
          'SELECT last_seq FROM workspace_event_counters WHERE workspace_id = $1',
          [devWid],
        )
      ).rows[0].last_seq,
    );
    const ok = await mia.api('POST', `/invites/${token}/accept`);
    expect(ok.status).toBe(200);
    expect(ok.body.workspace).toMatchObject({ id: devWid, role: 'member' });
    const boot = (await mia.api('GET', D('/bootstrap'))).body;
    expect(boot.channels.some((c: { id: string }) => c.id === ok.body.generalChannelId)).toBe(true);
    const joined = (
      await h.conn.pool.query(
        `SELECT payload FROM events WHERE workspace_id = $1 AND seq > $2 AND type = 'member.joined'`,
        [devWid, since],
      )
    ).rows;
    expect(joined.map((j) => j.payload.user.id)).toEqual([mia.userId]);
    // 수락은 멱등: 받은 사람이 같은 토큰으로 다시 수락하면 같은 응답 (다른 사람은 410, 아래 'WS-03 수락한 초대 링크 다시 열기')
    expect((await mia.api('POST', `/invites/${token}/accept`)).status).toBe(200);
  });

  it('WS-03 초대 링크: 만료·최대 사용 횟수·폐기를 검사하고, 이미 멤버면 그대로 돌려준다. 기본 채널에도 자동 참여한다', async () => {
    const dev = (await alice.api('GET', D('/bootstrap'))).body.channels.find(
      (c: { name: string }) => c.name === 'dev',
    );
    await h.conn.pool.query(
      `UPDATE workspaces SET settings = jsonb_set(settings, '{defaultChannelIds}', $2::jsonb) WHERE id = $1`,
      [devWid, JSON.stringify([dev.id])],
    );
    const link = (await alice.api('POST', D('/invite-links'), { expiresIn: '7d', maxUses: 1 }))
      .body;
    expect(link).toMatchObject({ maxUses: 1, useCount: 0, revokedAt: null });
    expect(
      (await alice.api('GET', D('/invite-links'))).body.map((l: { id: string }) => l.id),
    ).toContain(link.id);
    const ok = await noah.api('POST', `/invites/${link.token}/accept`);
    expect(ok.status).toBe(200);
    const chans = (await noah.api('GET', D('/bootstrap'))).body.channels.map(
      (c: { id: string }) => c.id,
    );
    expect(chans).toEqual(expect.arrayContaining([ok.body.generalChannelId, dev.id]));
    // 횟수를 다 썼다
    const dan2 = await login(h, 'dan');
    expect((await dan2.api('POST', `/invites/${link.token}/accept`)).status).toBe(410);
    expect(
      (await alice.api('GET', D('/invite-links'))).body.map((l: { id: string }) => l.id),
    ).not.toContain(link.id);

    const open = (
      await alice.api('POST', D('/invite-links'), { expiresIn: 'never', maxUses: null })
    ).body;
    // 이미 멤버(alice)는 그대로
    expect((await alice.api('POST', `/invites/${open.token}/accept`)).body.workspace.role).toBe(
      'owner',
    );
    expect((await alice.api('DELETE', D(`/invite-links/${open.id}`))).status).toBe(204);
    expect((await dan2.api('GET', `/invites/${open.token}`)).status).toBe(410);

    const expired = (
      await alice.api('POST', D('/invite-links'), { expiresIn: '1d', maxUses: null })
    ).body;
    await h.conn.pool.query(
      `UPDATE invite_links SET expires_at = now() - interval '1 minute' WHERE id = $1`,
      [expired.id],
    );
    expect((await dan2.api('POST', `/invites/${expired.token}/accept`)).status).toBe(410);
    expect((await dan2.api('GET', `/invites/${'x'.repeat(43)}`)).status).toBe(404);
    expect((await dan2.api('GET', '/invites/short')).status).toBe(400);
    await h.conn.pool.query(
      `UPDATE workspaces SET settings = jsonb_set(settings, '{defaultChannelIds}', '[]'::jsonb) WHERE id = $1`,
      [devWid],
    );
  });

  it('WS-03 초대 권한이 "관리자만"이면 일반 멤버는 403. 링크 폐기는 만든 사람이나 관리자만', async () => {
    const memberLink = (
      await grace.api('POST', D('/invite-links'), { expiresIn: '1d', maxUses: null })
    ).body;
    expect(memberLink.token).toBeDefined(); // 기본값 "모든 멤버"
    await h.conn.pool.query(
      `UPDATE workspaces SET settings = jsonb_set(settings, '{whoCanInvite}', '"admins"') WHERE id = $1`,
      [devWid],
    );
    expect((await grace.api('POST', D('/invites'), { emails: ['x@sae-a.test'] })).status).toBe(403);
    expect(
      (await grace.api('POST', D('/invite-links'), { expiresIn: '1d', maxUses: null })).status,
    ).toBe(403);
    expect(
      (await alice.api('POST', D('/invite-links'), { expiresIn: '1d', maxUses: null })).status,
    ).toBe(201);
    const adminLink = (
      await alice.api('POST', D('/invite-links'), { expiresIn: '1d', maxUses: null })
    ).body;
    expect((await grace.api('DELETE', D(`/invite-links/${adminLink.id}`))).status).toBe(403);
    expect((await grace.api('DELETE', D(`/invite-links/${memberLink.id}`))).status).toBe(204);
    await h.conn.pool.query(
      `UPDATE workspaces SET settings = jsonb_set(settings, '{whoCanInvite}', '"members"') WHERE id = $1`,
      [devWid],
    );
    // 워크스페이스 멤버가 아니면 초대 관리 경로 자체가 404
    expect((await dan.api('GET', D('/invite-links'))).status).toBe(404);
  });

  it('WS-03 ADM-04 초대 요청은 사용자별로 제한하고, 입력 검증을 한다', async () => {
    expect((await alice.api('POST', D('/invites'), { emails: [] })).status).toBe(400);
    expect((await alice.api('POST', D('/invites'), { emails: ['not-an-email'] })).status).toBe(400);
    expect(
      (await alice.api('POST', D('/invite-links'), { expiresIn: '2d', maxUses: null })).status,
    ).toBe(400);
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++)
      statuses.push(
        (await alice.api('POST', D('/invite-links'), { expiresIn: '1d', maxUses: 1 })).status,
      );
    expect(statuses[20]).toBe(429);
  });
});

describe('WS-03 수락한 초대 링크 다시 열기', () => {
  const D = (p: string) => `/workspaces/${devWid}${p}`;
  const tokenFromMail = (email: string) =>
    [...h.mail.sent]
      .reverse()
      .find((x) => x.to === email)
      ?.text.match(/\/invite\/([A-Za-z0-9_-]+)/)?.[1];

  it('WS-03 이메일 초대를 수락한 뒤 같은 링크를 다시 열면 "이미 멤버"로 200이고, 다시 수락해도 같은 응답이다', async () => {
    const olivia = await login(h, 'olivia');
    await alice.api('POST', D('/invites'), { emails: ['olivia@sae-a.test'] });
    await waitForJobs(h);
    const token = tokenFromMail('olivia@sae-a.test')!;
    const first = await olivia.api('POST', `/invites/${token}/accept`);
    expect(first.status).toBe(200);
    const again = await olivia.api('GET', `/invites/${token}`);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({
      kind: 'email',
      alreadyMember: true,
      email: 'olivia@sae-a.test',
      workspace: { id: devWid },
    });
    const reaccept = await olivia.api('POST', `/invites/${token}/accept`);
    expect(reaccept.status).toBe(200);
    expect(reaccept.body).toEqual(first.body);
  });

  it('WS-03 남이 수락한 이메일 초대를 멤버가 아닌 사람이 열면 410, 멤버가 열어도 받는 사람 이메일은 보이지 않는다', async () => {
    const paul = await login(h, 'paul'); // weave-dev 멤버 아님
    const grace = await login(h, 'grace'); // weave-dev 멤버
    await alice.api('POST', D('/invites'), { emails: ['quinn@sae-a.test'] });
    await waitForJobs(h);
    const token = tokenFromMail('quinn@sae-a.test')!;
    expect((await (await login(h, 'quinn')).api('POST', `/invites/${token}/accept`)).status).toBe(
      200,
    );
    const stranger = await paul.api('GET', `/invites/${token}`);
    expect(stranger.status).toBe(410);
    expect(JSON.stringify(stranger.body)).not.toContain('quinn');
    expect((await paul.api('POST', `/invites/${token}/accept`)).status).toBe(410);
    const coMember = await grace.api('GET', `/invites/${token}`);
    expect(coMember.status).toBe(200);
    expect(coMember.body).toMatchObject({ alreadyMember: true, email: null });
  });

  it('WS-03 횟수를 다 쓰거나 폐기한 초대 링크도 이미 멤버인 사람에게는 "이미 멤버"로 200', async () => {
    const ryan = await login(h, 'ryan');
    const link = (await alice.api('POST', D('/invite-links'), { expiresIn: '1d', maxUses: 1 }))
      .body;
    expect((await ryan.api('POST', `/invites/${link.token}/accept`)).status).toBe(200);
    const used = await ryan.api('GET', `/invites/${link.token}`);
    expect(used.status).toBe(200);
    expect(used.body).toMatchObject({ kind: 'link', alreadyMember: true });
    await alice.api('DELETE', D(`/invite-links/${link.id}`));
    expect((await ryan.api('GET', `/invites/${link.token}`)).body.alreadyMember).toBe(true);
    expect((await ryan.api('POST', `/invites/${link.token}/accept`)).status).toBe(200);
    expect((await (await login(h, 'sara')).api('GET', `/invites/${link.token}`)).status).toBe(410);
  });
});
