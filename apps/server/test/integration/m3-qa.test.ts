// QA: M3 인수 조건 중 기존 통합 테스트(m3, m3-security)에 빠져 있던 것
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
let alice: Session;
let wid: string;

beforeAll(async () => {
  h = await startHarness();
  alice = await login(h, 'alice');
  wid = ((await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>).find(
    (w) => w.slug === 'sae-a',
  )!.id;
});
afterAll(async () => h?.close());
beforeEach(async () => {
  if (!h) return;
  await resetWriteLimits(h);
  const keys = await h.conn.redis.keys('rl:*');
  if (keys.length) await h.conn.redis.del(...keys);
});

const W = (p: string) => `/workspaces/${wid}${p}`;
const post = (s: Session, cid: string, content: unknown, extra: Record<string, unknown> = {}) =>
  s.api('POST', W(`/channels/${cid}/messages`), {
    clientMsgId: uuidv7(),
    contentJson: typeof content === 'string' ? doc(content) : content,
    ...extra,
  });
const mention = (uid: string, text: string) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'mention', attrs: { kind: 'user', userId: uid } },
        { type: 'text', text },
      ],
    },
  ],
});
const subscribe = (s: Session) =>
  s.api('POST', '/me/push-subscriptions', {
    endpoint: `https://push.example/${s.userId}/qa`,
    keys: { p256dh: 'BOr_x-1abc', auth: 'k9_-abc' },
  });
const pushTo = (uid: string) => h.push.sent.filter((p) => p.target.endpoint.includes(uid));
const dmWith = async (from: Session, to: Session) =>
  (await from.api('POST', W('/conversations/dm'), { userIds: [to.userId] })).body.id as string;
const channel = async (s: Session, name: string, members: Session[]) =>
  (
    await s.api('POST', W('/channels'), {
      name,
      type: 'public',
      memberIds: members.map((m) => m.userId),
    })
  ).body.id as string;

describe('NOTI-03 알림 설정 (보충)', () => {
  it('NOTI-03 키워드는 최대 20개 (21개는 400), 키워드가 들어간 메시지는 kind=keyword로 알린다', async () => {
    const s = await login(h, 'frank');
    const twenty = Array.from({ length: 20 }, (_, i) => `키워드${i}`);
    expect((await s.api('PATCH', W('/me/notifications'), { keywords: twenty })).status).toBe(200);
    expect(
      (await s.api('PATCH', W('/me/notifications'), { keywords: [...twenty, '하나더'] })).status,
    ).toBe(400);
    await s.api('PATCH', W('/me/notifications'), { keywords: ['출하일정'] });
    await subscribe(s);
    const cid = await channel(alice, `qa-kw-${Date.now().toString(36)}`, [s]);
    h.push.sent.length = 0;
    await post(alice, cid, '이번 주 출하일정 공유합니다');
    await post(alice, cid, '관계없는 이야기');
    await waitForJobs(h);
    const sent = pushTo(s.userId);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.payload).toMatchObject({ kind: 'keyword', channelId: cid });
  });

  it('NOTI-03 스레드 알림: 팔로우한 스레드의 모든 답글(기본) / "멘션만"이면 멘션된 답글만 알린다', async () => {
    const s = await login(h, 'grace');
    await subscribe(s);
    const cid = await channel(alice, `qa-thr-noti-${Date.now().toString(36)}`, [s]);
    const root = (await post(s, cid, '내가 쓴 루트')).body; // 루트 작성자 → 자동 팔로우
    expect((await s.api('GET', W('/me/notifications'))).body.notifyThreads).toBe('all');
    h.push.sent.length = 0;
    await post(alice, cid, '첫 답글', { threadRootId: root.id });
    await waitForJobs(h);
    expect(pushTo(s.userId).map((p) => p.payload.kind)).toEqual(['thread_reply']);
    await s.api('PATCH', W('/me/notifications'), { notifyThreads: 'mentions' });
    h.push.sent.length = 0;
    await post(alice, cid, '멘션 없는 답글', { threadRootId: root.id });
    await post(alice, cid, mention(s.userId, ' 멘션 답글'), { threadRootId: root.id });
    await waitForJobs(h);
    const kinds = pushTo(s.userId).map((p) => p.payload.kind);
    expect(kinds).toEqual(['mention']);
  });

  it('NOTI-03 알림 소리를 끄면 알림 페이로드의 sound가 false다', async () => {
    const s = await login(h, 'henry');
    await subscribe(s);
    const dm = await dmWith(alice, s);
    expect((await s.api('PATCH', '/me/preferences', { notifySound: false })).body).toMatchObject({
      notifySound: false,
    });
    h.push.sent.length = 0;
    await post(alice, dm, '소리 없이');
    await waitForJobs(h);
    expect(pushTo(s.userId)[0]!.payload.sound).toBe(false);
    await s.api('PATCH', '/me/preferences', { notifySound: true });
  });
});

describe('NOTI-05 · NOTI-06 (보충)', () => {
  it('NOTI-05 방해금지가 끝난 뒤 그동안 밀린 알림을 한꺼번에 보내지 않는다', async () => {
    const s = await login(h, 'iris');
    await subscribe(s);
    const dm = await dmWith(alice, s);
    await s.api('PUT', '/me/dnd', { until: new Date(Date.now() + 3600_000).toISOString() });
    h.push.sent.length = 0;
    await post(alice, dm, '방해금지 중 1');
    await post(alice, dm, '방해금지 중 2');
    await waitForJobs(h);
    expect(pushTo(s.userId)).toEqual([]);
    await s.api('DELETE', '/me/dnd');
    await waitForJobs(h);
    expect(pushTo(s.userId)).toEqual([]); // 끝나도 밀린 알림이 오지 않는다
    const { rows } = await h.conn.pool.query(
      `SELECT count(*)::int AS n FROM jobs WHERE kind LIKE 'notify.push%' AND payload->>'userId' = $1`,
      [s.userId],
    );
    expect(rows[0].n).toBe(0);
    await post(alice, dm, '끝난 뒤 새 메시지'); // 새로 온 것만 알린다
    await waitForJobs(h);
    expect(pushTo(s.userId).map((p) => p.payload.body)).toEqual(['끝난 뒤 새 메시지']);
  });

  it('NOTI-06 15분 동안 쌓인 DM·멘션은 이메일 한 통에 묶는다', async () => {
    const s = await login(h, 'jack');
    const dm = await dmWith(alice, s);
    const cid = await channel(alice, `qa-mail-${Date.now().toString(36)}`, [s]);
    const m1 = (await post(alice, dm, '묶음 DM 첫째')).body;
    const m2 = (await post(alice, cid, mention(s.userId, ' 묶음 멘션 둘째'))).body;
    const m3 = (await post(alice, dm, '묶음 DM 셋째')).body;
    await waitForJobs(h);
    await h.conn.pool.query(
      `UPDATE mention_inbox SET created_at = now() - interval '16 minutes' WHERE message_id = ANY($1)`,
      [[m1.id, m2.id, m3.id]],
    );
    await h.conn.pool.query(
      `UPDATE jobs SET run_at = now() WHERE kind = 'notify.email' AND payload->>'userId' = $1`,
      [s.userId],
    );
    await h.conn.redis.lpush('jobs:wake', '1');
    await waitForJobs(h);
    const mails = h.mail.sent.filter((x) => x.to === 'jack@sae-a.test');
    expect(mails).toHaveLength(1);
    for (const t of ['묶음 DM 첫째', '묶음 멘션 둘째', '묶음 DM 셋째'])
      expect(mails[0]!.text).toContain(t);
  });
});

describe('SRCH-02 · FILE-01 (보충)', () => {
  it('SRCH-02 in:@사람은 그 사람과의 DM, has:link는 링크가 있는 메시지만 찾는다', async () => {
    const s = await login(h, 'kate');
    const dm = await dmWith(alice, s);
    const cid = await channel(alice, `qa-srch-${Date.now().toString(36)}`, [s]);
    const tag = `qasrch${Date.now().toString(36)}`;
    await post(alice, dm, `${tag} DM 본문`);
    await post(alice, cid, `${tag} 채널 본문`);
    const linked = (
      await post(alice, cid, {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: `${tag} 링크 ` },
              {
                type: 'text',
                text: 'example.com',
                marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
              },
            ],
          },
        ],
      })
    ).body;
    const q = async (query: string) =>
      (await alice.api('GET', W(`/search/messages?q=${encodeURIComponent(query)}`))).body.hits.map(
        (x: { message: { contentText: string; id: string } }) => x.message,
      );
    const inDm = await q(`${tag} in:@kate`);
    expect(inDm.map((m: { contentText: string }) => m.contentText)).toEqual([`${tag} DM 본문`]);
    const withLink = await q(`${tag} has:link`);
    expect(withLink.map((m: { id: string }) => m.id)).toEqual([linked.id]);
  });

  it('FILE-01 메시지 하나에 첨부는 10개까지 (11개는 400)', async () => {
    const cid = await channel(alice, `qa-files-${Date.now().toString(36)}`, []);
    const r = await post(alice, cid, 'x', {
      fileIds: Array.from({ length: 11 }, () => uuidv7()),
    });
    expect(r.status).toBe(400);
  });
});
