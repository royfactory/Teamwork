import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  doc,
  login,
  resetWriteLimits,
  startHarness,
  type Harness,
  type Session,
} from './harness.js';

let h: Harness;
let alice: Session; // sae-a 소유자
let bob: Session; // 관리자
let carol: Session; // 멤버
let dan: Session; // 멤버 (weave-dev에는 없음)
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
  if (h) await resetWriteLimits(h);
});

const W = (path: string) => `/workspaces/${wid}${path}`;
const newChannel = async (
  s: Session,
  name: string,
  type: 'public' | 'private' = 'public',
  memberIds?: string[],
) => {
  const r = await s.api('POST', W('/channels'), {
    name,
    type,
    ...(memberIds ? { memberIds } : {}),
  });
  if (r.status !== 200 && r.status !== 201)
    throw new Error(`create ${name}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as { id: string; name: string; memberCount: number; createdBy: string };
};
/** 전송 Rate limit(초당 5건)은 따로 검증하므로, 다른 테스트에서는 카운터를 비우고 보낸다 */
const send = async (s: Session, cid: string, text: string, clientMsgId = uuidv7()) => {
  await h.conn.redis.del(`rl:msg:${s.userId}`);
  return s.api('POST', W(`/channels/${cid}/messages`), { clientMsgId, contentJson: doc(text) });
};
const sendDoc = async (s: Session, cid: string, contentJson: unknown) => {
  await h.conn.redis.del(`rl:msg:${s.userId}`);
  return s.api('POST', W(`/channels/${cid}/messages`), { clientMsgId: uuidv7(), contentJson });
};

describe('WS-01 / WS-02 워크스페이스', () => {
  it('WS-02 내가 참여한 워크스페이스 목록과 역할을 받는다', async () => {
    const r = await alice.api('GET', '/workspaces');
    expect(r.body.map((w: { slug: string }) => w.slug)).toEqual(['sae-a', 'weave-dev']);
    expect(r.body[0].role).toBe('owner');
    expect((await dan.api('GET', '/workspaces')).body.map((w: { slug: string }) => w.slug)).toEqual(
      ['sae-a'],
    );
  });

  it('WS-01 만든 사람이 소유자가 되고 #general이 자동으로 생긴다', async () => {
    const r = await carol.api('POST', '/workspaces', {
      name: '디자인 스튜디오',
      slug: 'design-studio',
    });
    expect(r.status).toBe(201);
    expect(r.body.workspace).toMatchObject({ slug: 'design-studio', role: 'owner' });
    expect(r.body.generalChannel).toMatchObject({
      name: 'general',
      isGeneral: true,
      memberCount: 1,
    });
    const boot = await carol.api('GET', `/workspaces/${r.body.workspace.id}/bootstrap`);
    expect(boot.body.channels.map((c: { name: string }) => c.name)).toEqual(['general']);
  });

  it('WS-01 이미 쓰인 slug는 409, 형식이 틀리면 400', async () => {
    expect((await carol.api('POST', '/workspaces', { name: 'x', slug: 'sae-a' })).status).toBe(409);
    expect((await carol.api('POST', '/workspaces', { name: 'x', slug: 'Bad Slug!' })).status).toBe(
      400,
    );
    expect((await carol.api('POST', '/workspaces', { name: 'x', slug: 'ab' })).status).toBe(400);
  });

  it('04 §6.3 bootstrap: 사이드바 대화방, 멤버, 안 읽음, 이벤트 커서를 한 번에 준다', async () => {
    const r = await alice.api('GET', W('/bootstrap'));
    expect(r.status).toBe(200);
    expect(r.body.me.role).toBe('owner');
    expect(r.body.users).toHaveLength(30);
    expect(r.body.eventSeq).toBeGreaterThanOrEqual(0);
    const general = r.body.channels.find((c: { isGeneral: boolean }) => c.isGeneral);
    expect(general).toMatchObject({ name: 'general', type: 'public' });
    const dm = r.body.channels.find((c: { type: string }) => c.type === 'dm');
    expect(dm.dmUserIds).toContain(alice.userId);
  });

  it('ADM-03 멤버가 아닌 워크스페이스는 존재 여부를 숨긴다 (404)', async () => {
    expect((await dan.api('GET', `/workspaces/${devWid}/bootstrap`)).status).toBe(404);
    expect((await dan.api('GET', `/workspaces/${uuidv7()}/bootstrap`)).status).toBe(404);
    expect((await dan.api('GET', `/workspaces/${devWid}/channels`)).status).toBe(404);
  });
});

describe('CH-01 ~ CH-05 채널', () => {
  it('CH-01 이름을 정규화해서 만들고, 만든 사람이 자동으로 참여한다', async () => {
    const c = await newChannel(carol, '  Weave QA 공지 ');
    expect(c.name).toBe('weave-qa-공지');
    expect(c.memberCount).toBe(1);
    const msgs = await carol.api('GET', W(`/channels/${c.id}/messages`));
    expect(msgs.body.messages[0]).toMatchObject({ kind: 'system', systemType: 'member_joined' });
  });

  it('CH-01 같은 워크스페이스 안에서 이름 중복은 409, 허용하지 않는 문자는 400', async () => {
    await newChannel(carol, 'dup-test');
    expect(
      (await carol.api('POST', W('/channels'), { name: 'DUP test', type: 'private' })).status,
    ).toBe(409);
    expect(
      (await carol.api('POST', W('/channels'), { name: '공지!', type: 'public' })).status,
    ).toBe(400);
  });

  it('CH-01 만들 때 함께 초대한 멤버가 들어간다 (워크스페이스 멤버가 아닌 ID는 무시)', async () => {
    const c = await newChannel(alice, 'invite-at-create', 'public', [bob.userId, uuidv7()]);
    expect(c.memberCount).toBe(2);
  });

  it('CH-02 채널 멤버는 주제를 바꿀 수 있고 시스템 메시지가 남는다', async () => {
    const c = await newChannel(alice, 'topic-test', 'public', [carol.userId]);
    const r = await carol.api('PATCH', W(`/channels/${c.id}`), { topic: '이번 주 목표' });
    expect(r.status).toBe(200);
    expect(r.body.topic).toBe('이번 주 목표');
    const msgs = (await carol.api('GET', W(`/channels/${c.id}/messages`))).body.messages;
    expect(msgs.at(-1)).toMatchObject({
      systemType: 'topic_changed',
      systemData: { new: '이번 주 목표' },
    });
  });

  it('CH-02 이름 변경은 만든 사람과 관리자만 할 수 있다', async () => {
    const c = await newChannel(alice, 'rename-test', 'public', [carol.userId]);
    expect((await carol.api('PATCH', W(`/channels/${c.id}`), { name: 'by-carol' })).status).toBe(
      403,
    );
    expect((await bob.api('PATCH', W(`/channels/${c.id}`), { name: 'by-admin' })).status).toBe(200);
    expect(
      (await alice.api('PATCH', W(`/channels/${c.id}`), { name: 'by-creator' })).body.name,
    ).toBe('by-creator');
  });

  it('CH-02 채널 멤버가 아니면 주제를 바꿀 수 없다', async () => {
    const c = await newChannel(alice, 'outsider-topic');
    expect((await dan.api('PATCH', W(`/channels/${c.id}`), { topic: 'x' })).status).toBe(403);
  });

  it('CH-03 채널 브라우저: 공개 채널 + 내가 멤버인 비공개 채널만 보인다', async () => {
    const priv = await newChannel(alice, 'secret-plan', 'private');
    const forAlice = (await alice.api('GET', W('/channels?q=secret'))).body;
    const forDan = (await dan.api('GET', W('/channels?q=secret'))).body;
    expect(forAlice.map((c: { id: string }) => c.id)).toContain(priv.id);
    expect(forDan.map((c: { id: string }) => c.id)).not.toContain(priv.id);
  });

  it('CH-03 공개 채널은 참여 전에도 미리보기로 메시지를 읽을 수 있고, 참여해야 쓸 수 있다', async () => {
    const c = await newChannel(alice, 'preview-test');
    await send(alice, c.id, '미리보기 확인');
    expect(
      (await dan.api('GET', W(`/channels/${c.id}/messages`))).body.messages.at(-1).contentText,
    ).toBe('미리보기 확인');
    expect((await send(dan, c.id, '참여 전')).status).toBe(403);
    expect((await dan.api('POST', W(`/channels/${c.id}/join`))).status).toBe(200);
    expect((await send(dan, c.id, '참여 후')).status).toBe(201);
  });

  it('ADM-03 비공개 채널은 멤버가 아니면 어떤 경로로도 404', async () => {
    const priv = await newChannel(alice, 'private-404', 'private');
    const m = (await send(alice, priv.id, '기밀')).body;
    expect((await dan.api('GET', W(`/channels/${priv.id}`))).status).toBe(404);
    expect((await dan.api('GET', W(`/channels/${priv.id}/messages`))).status).toBe(404);
    expect((await dan.api('GET', W(`/channels/${priv.id}/members`))).status).toBe(404);
    expect((await dan.api('POST', W(`/channels/${priv.id}/join`))).status).toBe(404);
    expect((await dan.api('GET', W(`/messages/${m.id}`))).status).toBe(404);
    expect((await dan.api('PATCH', W(`/channels/${priv.id}`), { topic: 'x' })).status).toBe(404);
  });

  it('ADM-03 다른 워크스페이스의 채널 ID로는 접근할 수 없다', async () => {
    const boot = (await alice.api('GET', `/workspaces/${devWid}/bootstrap`)).body;
    const devChannel = boot.channels[0].id;
    expect((await alice.api('GET', W(`/channels/${devChannel}`))).status).toBe(404);
  });

  it('CH-04 채널 멤버는 다른 사람을 추가할 수 있고, 내보내기는 만든 사람·관리자만 할 수 있다', async () => {
    const c = await newChannel(alice, 'members-test', 'public', [carol.userId]);
    expect(
      (await carol.api('POST', W(`/channels/${c.id}/members`), { userIds: [dan.userId] })).body
        .memberCount,
    ).toBe(3);
    expect((await carol.api('DELETE', W(`/channels/${c.id}/members/${dan.userId}`))).status).toBe(
      403,
    );
    expect((await alice.api('DELETE', W(`/channels/${c.id}/members/${dan.userId}`))).status).toBe(
      204,
    );
    const members = (await alice.api('GET', W(`/channels/${c.id}/members`))).body.map(
      (m: { userId: string }) => m.userId,
    );
    expect(members).not.toContain(dan.userId);
    const last = (await alice.api('GET', W(`/channels/${c.id}/messages`))).body.messages.at(-1);
    expect(last).toMatchObject({
      systemType: 'member_left',
      systemData: { userIds: [dan.userId], by: alice.userId },
    });
  });

  it('CH-04 누구나 스스로 나갈 수 있지만 #general은 나갈 수 없다', async () => {
    const c = await newChannel(alice, 'leave-test', 'public', [carol.userId]);
    expect((await carol.api('DELETE', W(`/channels/${c.id}/members/${carol.userId}`))).status).toBe(
      204,
    );
    const general = (await carol.api('GET', W('/bootstrap'))).body.channels.find(
      (x: { isGeneral: boolean }) => x.isGeneral,
    );
    const r = await carol.api('DELETE', W(`/channels/${general.id}/members/${carol.userId}`));
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('GENERAL_CHANNEL_PROTECTED');
  });

  it('CH-04 비공개 채널에서 나가면 다시 볼 수 없다', async () => {
    const c = await newChannel(alice, 'private-leave', 'private', [carol.userId]);
    await carol.api('DELETE', W(`/channels/${c.id}/members/${carol.userId}`));
    expect((await carol.api('GET', W(`/channels/${c.id}/messages`))).status).toBe(404);
  });

  it('CH-05 보관된 채널은 읽기 전용이 되고, 사이드바에서 빠지며, 보관 해제는 관리자만 할 수 있다', async () => {
    const c = await newChannel(carol, 'archive-test');
    expect(
      (await carol.api('POST', W(`/channels/${c.id}/archive`))).body.archivedAt,
    ).not.toBeNull();
    const r = await send(carol, c.id, '보관 후');
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('CHANNEL_ARCHIVED');
    expect(
      (await carol.api('GET', W('/bootstrap'))).body.channels.map((x: { id: string }) => x.id),
    ).not.toContain(c.id);
    expect(
      (await carol.api('GET', W('/channels?archived=true'))).body.map((x: { id: string }) => x.id),
    ).toContain(c.id);
    expect((await carol.api('POST', W(`/channels/${c.id}/unarchive`))).status).toBe(403);
    expect((await bob.api('POST', W(`/channels/${c.id}/unarchive`))).body.archivedAt).toBeNull();
  });

  it('CH-05 #general은 보관할 수 없다', async () => {
    const general = (await alice.api('GET', W('/bootstrap'))).body.channels.find(
      (x: { isGeneral: boolean }) => x.isGeneral,
    );
    expect((await alice.api('POST', W(`/channels/${general.id}/archive`))).status).toBe(409);
  });
});

describe('CH-06 / CH-07 DM', () => {
  it('CH-06 같은 두 사람의 DM은 하나만 있다 (누가 열어도 같은 DM)', async () => {
    const a = (await carol.api('POST', W('/conversations/dm'), { userIds: [dan.userId] })).body;
    const b = (await dan.api('POST', W('/conversations/dm'), { userIds: [carol.userId] })).body;
    expect(a.id).toBe(b.id);
    expect(a.type).toBe('dm');
    expect([...a.dmUserIds].sort()).toEqual([carol.userId, dan.userId].sort());
  });

  it('CH-06 나에게 보내는 DM(메모장)을 쓸 수 있다', async () => {
    const r = (await dan.api('POST', W('/conversations/dm'), { userIds: [] })).body;
    expect(r.dmUserIds).toEqual([dan.userId]);
    expect((await send(dan, r.id, '메모')).status).toBe(201);
  });

  it('CH-07 3명 이상이면 그룹 DM이고, 멤버 구성이 같으면 기존 것을 연다', async () => {
    const a = (
      await carol.api('POST', W('/conversations/dm'), { userIds: [dan.userId, bob.userId] })
    ).body;
    const b = (
      await bob.api('POST', W('/conversations/dm'), { userIds: [carol.userId, dan.userId] })
    ).body;
    expect(a.type).toBe('group_dm');
    expect(a.id).toBe(b.id);
  });

  it('DM은 참여자가 아니면 404', async () => {
    const dm = (await carol.api('POST', W('/conversations/dm'), { userIds: [dan.userId] })).body;
    expect((await alice.api('GET', W(`/channels/${dm.id}/messages`))).status).toBe(404);
  });

  it('워크스페이스 멤버가 아닌 사람과는 DM을 열 수 없다', async () => {
    expect((await carol.api('POST', W('/conversations/dm'), { userIds: [uuidv7()] })).status).toBe(
      404,
    );
  });
});

describe('MSG 메시지', () => {
  let cid: string;
  beforeAll(async () => {
    cid = (await newChannel(alice, 'msg-test', 'public', [bob.userId, carol.userId])).id;
  });

  it('MSG-01 보내면 201과 seq가 붙은 메시지를 돌려준다', async () => {
    const r = await send(carol, cid, '안녕하세요');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ contentText: '안녕하세요', userId: carol.userId, kind: 'user' });
    expect(r.body.seq).toBeGreaterThan(0);
  });

  it('MSG-01 같은 clientMsgId로 다시 보내면 새로 만들지 않고 기존 메시지를 돌려준다 (200)', async () => {
    const clientMsgId = uuidv7();
    const a = await send(carol, cid, '한 번만', clientMsgId);
    const b = await send(carol, cid, '한 번만', clientMsgId);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.id).toBe(a.body.id);
  });

  it('MSG-01 동시에 같은 clientMsgId로 보내도 메시지는 하나다', async () => {
    const clientMsgId = uuidv7();
    const rs = await Promise.all([
      send(bob, cid, '동시', clientMsgId),
      send(bob, cid, '동시', clientMsgId),
    ]);
    expect(new Set(rs.map((r) => r.body.id)).size).toBe(1);
  });

  it('MSG-01 빈 메시지와 공백만 있는 메시지는 보낼 수 없다', async () => {
    expect((await send(carol, cid, '   ')).status).toBe(400);
    expect(
      (await sendDoc(carol, cid, { type: 'doc', content: [{ type: 'paragraph' }] })).status,
    ).toBe(400);
  });

  it('MSG-01 40,000자를 넘으면 거절한다', async () => {
    expect((await send(carol, cid, '가'.repeat(40_000))).status).toBe(201);
    expect((await send(carol, cid, '가'.repeat(40_001))).status).toBe(400);
  });

  it('MSG-02 서식이 있는 문서를 저장하고 일반 텍스트(content_text)를 만든다', async () => {
    const contentJson = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '굵게', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' 보통' },
          ],
        },
        {
          type: 'codeBlock',
          attrs: { language: 'ts' },
          content: [{ type: 'text', text: 'const a = 1' }],
        },
      ],
    };
    const r = await sendDoc(carol, cid, contentJson);
    expect(r.status).toBe(201);
    expect(r.body.contentText).toBe('굵게 보통\nconst a = 1');
    expect(r.body.contentJson).toEqual(contentJson);
  });

  it('MSG-02 javascript: 링크나 모르는 노드가 들어간 문서는 거절한다 (XSS)', async () => {
    const bad = (node: unknown) => sendDoc(carol, cid, { type: 'doc', content: [node] });
    expect(
      (
        await bad({
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'x',
              marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
            },
          ],
        })
      ).status,
    ).toBe(400);
    expect((await bad({ type: 'html', html: '<img onerror=alert(1)>' })).status).toBe(400);
  });

  it('MSG-05 자기 메시지만 편집할 수 있고 editedAt이 설정된다', async () => {
    const m = (await send(carol, cid, '오타있음')).body;
    expect(
      (await bob.api('PATCH', W(`/messages/${m.id}`), { contentJson: doc('남이 고침') })).status,
    ).toBe(403);
    const r = await carol.api('PATCH', W(`/messages/${m.id}`), { contentJson: doc('오타 없음') });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ contentText: '오타 없음', seq: m.seq });
    expect(r.body.editedAt).not.toBeNull();
  });

  it('MSG-06 자기 메시지는 삭제할 수 있고, 답글이 없으면 목록에서 사라진다', async () => {
    const m = (await send(carol, cid, '지울 메시지')).body;
    expect((await carol.api('DELETE', W(`/messages/${m.id}`))).status).toBe(204);
    const list = (await carol.api('GET', W(`/channels/${cid}/messages`))).body.messages;
    expect(list.map((x: { id: string }) => x.id)).not.toContain(m.id);
    expect(
      (await carol.api('PATCH', W(`/messages/${m.id}`), { contentJson: doc('부활') })).status,
    ).toBe(404);
  });

  it('MSG-06 관리자는 다른 사람 메시지를 지울 수 있고, 일반 멤버는 못 한다', async () => {
    const m = (await send(carol, cid, '관리자 삭제 대상')).body;
    expect((await alice.api('GET', W(`/messages/${m.id}`))).status).toBe(200);
    const asMember = await (await login(h, 'dan')).api('POST', W(`/channels/${cid}/join`));
    expect(asMember.status).toBe(200);
    expect((await dan.api('DELETE', W(`/messages/${m.id}`))).status).toBe(403);
    expect((await bob.api('DELETE', W(`/messages/${m.id}`))).status).toBe(204);
  });

  it('MSG-06 삭제된 메시지는 단건 조회해도 본문이 보이지 않는다', async () => {
    const m = (await send(carol, cid, '비밀이었음')).body;
    await carol.api('DELETE', W(`/messages/${m.id}`));
    const r = (await carol.api('GET', W(`/messages/${m.id}`))).body;
    expect(r.deletedAt).not.toBeNull();
    expect(r.contentJson).toBeNull();
    expect(r.contentText).toBe('');
  });
});

describe('MSG-09 히스토리 페이지', () => {
  let cid: string;
  let seqs: number[];
  beforeAll(async () => {
    cid = (await newChannel(alice, 'history-test')).id;
    seqs = [];
    for (let i = 1; i <= 12; i++) {
      seqs.push((await send(alice, cid, `메시지 ${i}`)).body.seq);
    }
  });

  it('MSG-09 기본은 최신 메시지부터, 결과는 seq 오름차순', async () => {
    const r = (await alice.api('GET', W(`/channels/${cid}/messages?limit=5`))).body;
    expect(r.messages.map((m: { contentText: string }) => m.contentText)).toEqual([
      '메시지 8',
      '메시지 9',
      '메시지 10',
      '메시지 11',
      '메시지 12',
    ]);
    expect(r.hasMoreBefore).toBe(true);
    expect(r.hasMoreAfter).toBe(false);
  });

  it('MSG-09 위로 스크롤: before=seq', async () => {
    const r = (await alice.api('GET', W(`/channels/${cid}/messages?before=${seqs[7]}&limit=3`)))
      .body;
    expect(r.messages.map((m: { contentText: string }) => m.contentText)).toEqual([
      '메시지 5',
      '메시지 6',
      '메시지 7',
    ]);
    expect(r.hasMoreAfter).toBe(true);
  });

  it('MSG-09 이어 받기: after=seq', async () => {
    const r = (await alice.api('GET', W(`/channels/${cid}/messages?after=${seqs[9]}`))).body;
    expect(r.messages.map((m: { contentText: string }) => m.contentText)).toEqual([
      '메시지 11',
      '메시지 12',
    ]);
    expect(r.hasMoreBefore).toBe(true);
  });

  it('MSG-09 특정 메시지로 점프: around=seq면 그 메시지가 가운데 온다', async () => {
    const r = (await alice.api('GET', W(`/channels/${cid}/messages?around=${seqs[5]}&limit=4`)))
      .body;
    expect(r.messages.map((m: { contentText: string }) => m.contentText)).toEqual([
      '메시지 4',
      '메시지 5',
      '메시지 6',
      '메시지 7',
    ]);
    expect(r.hasMoreBefore).toBe(true);
    expect(r.hasMoreAfter).toBe(true);
  });
});

describe('NOTI-01 읽음 처리 · 안 읽음 표시', () => {
  it('NOTI-01 다른 사람이 보낸 메시지는 안 읽음, 읽음 처리하면 사라진다. 내 메시지는 안 읽음이 아니다', async () => {
    const c = await newChannel(alice, 'unread-test', 'public', [carol.userId]);
    const sidebar = async (s: Session) =>
      (await s.api('GET', W('/bootstrap'))).body.channels.find(
        (x: { id: string }) => x.id === c.id,
      );
    expect((await sidebar(carol)).hasUnread).toBe(false); // 시스템 메시지는 안 읽음으로 치지 않는다
    const m = (await send(alice, c.id, '확인 부탁')).body;
    expect((await sidebar(alice)).hasUnread).toBe(false);
    expect((await sidebar(carol)).hasUnread).toBe(true);
    const r = await carol.api('POST', W(`/channels/${c.id}/read`), { seq: m.seq });
    expect(r.body).toMatchObject({ channelId: c.id, lastReadSeq: m.seq });
    expect((await sidebar(carol)).hasUnread).toBe(false);
  });

  it('NOTI-01 읽음 위치는 앞으로만 이동하고, 채널의 마지막 seq를 넘지 않는다', async () => {
    const c = await newChannel(alice, 'read-forward', 'public', [carol.userId]);
    const m = (await send(alice, c.id, 'x')).body;
    await carol.api('POST', W(`/channels/${c.id}/read`), { seq: m.seq });
    expect(
      (await carol.api('POST', W(`/channels/${c.id}/read`), { seq: 1 })).body.lastReadSeq,
    ).toBe(m.seq);
    expect(
      (await carol.api('POST', W(`/channels/${c.id}/read`), { seq: 999_999 })).body.lastReadSeq,
    ).toBe(m.seq);
  });

  it('ADM-04 메시지 전송은 사용자당 초당 5건으로 제한한다', async () => {
    const c = await newChannel(alice, 'rate-test');
    await h.conn.redis.del(`rl:msg:${alice.userId}`);
    const raw = (i: number) =>
      alice.api('POST', W(`/channels/${c.id}/messages`), {
        clientMsgId: uuidv7(),
        contentJson: doc(`r${i}`),
      });
    const rs = await Promise.all(Array.from({ length: 7 }, (_, i) => raw(i)));
    expect(rs.filter((r) => r.status === 429).length).toBeGreaterThan(0);
    expect(rs.find((r) => r.status === 429)!.headers['retry-after']).toBeDefined();
  });
});

const eventsOf = async (type: string, audienceId: string, sinceSeq = 0) =>
  (
    await h.conn.pool.query(
      `SELECT seq, payload FROM events
        WHERE workspace_id = $1 AND type = $2 AND audience_id = $3 AND seq > $4 ORDER BY seq`,
      [wid, type, audienceId, sinceSeq],
    )
  ).rows as Array<{ seq: string; payload: any }>;
const eventSeq = async () =>
  Number(
    (
      await h.conn.pool.query(
        'SELECT last_seq FROM workspace_event_counters WHERE workspace_id = $1',
        [wid],
      )
    ).rows[0].last_seq,
  );
const rail = async (s: Session) =>
  (
    (await s.api('GET', '/workspaces')).body as Array<{
      id: string;
      hasUnread: boolean;
      mentionCount: number;
    }>
  ).find((w) => w.id === wid)!;
const sidebarOf = async (s: Session, cid: string) =>
  (await s.api('GET', W('/bootstrap'))).body.channels.find((x: { id: string }) => x.id === cid);

describe('CH-02 공개 → 비공개 전환', () => {
  let cid: string;
  it('CH-02 관리자만 공개 채널을 비공개로 바꿀 수 있고, 시스템 메시지와 channel.updated가 남는다', async () => {
    cid = (await newChannel(carol, 'to-private', 'public', [alice.userId])).id;
    // 채널 생성자(일반 멤버)는 못 한다
    expect((await carol.api('POST', W(`/channels/${cid}/make-private`))).status).toBe(403);
    const since = await eventSeq();
    const r = await alice.api('POST', W(`/channels/${cid}/make-private`));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: cid, type: 'private' });
    const msgs = (await carol.api('GET', W(`/channels/${cid}/messages`))).body.messages;
    expect(msgs.at(-1)).toMatchObject({ kind: 'system', systemType: 'made_private' });
    const { rows } = await h.conn.pool.query(
      `SELECT audience_kind, audience_id, payload FROM events
        WHERE workspace_id = $1 AND type = 'channel.updated' AND seq > $2`,
      [wid, since],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ audience_kind: 'channel', audience_id: cid });
    expect(rows[0].payload.channel.type).toBe('private');
  });

  it('CH-02 전환 후 비멤버에게는 미리보기·채널 브라우저·참여 모두 404로 사라진다', async () => {
    expect((await dan.api('GET', W(`/channels/${cid}`))).status).toBe(404);
    expect((await dan.api('GET', W(`/channels/${cid}/messages`))).status).toBe(404);
    expect((await dan.api('POST', W(`/channels/${cid}/join`))).status).toBe(404);
    const browse = (await dan.api('GET', W('/channels?q=to-private'))).body;
    expect(browse.map((c: { id: string }) => c.id)).not.toContain(cid);
    // 멤버는 그대로 볼 수 있다
    expect((await carol.api('GET', W(`/channels/${cid}`))).status).toBe(200);
  });

  it('CH-02 #general·보관된 채널·이미 비공개인 채널은 전환할 수 없고, 비공개→공개 경로는 없다', async () => {
    const boot = (await alice.api('GET', W('/bootstrap'))).body;
    const general = boot.channels.find((c: { isGeneral: boolean }) => c.isGeneral);
    const g = await alice.api('POST', W(`/channels/${general.id}/make-private`));
    expect(g.status).toBe(409);
    expect(g.body.error.code).toBe('GENERAL_CHANNEL_PROTECTED');

    const archived = await newChannel(alice, 'archived-to-private');
    await alice.api('POST', W(`/channels/${archived.id}/archive`));
    const a = await alice.api('POST', W(`/channels/${archived.id}/make-private`));
    expect(a.status).toBe(409);
    expect(a.body.error.code).toBe('CHANNEL_ARCHIVED');

    const again = await alice.api('POST', W(`/channels/${cid}/make-private`));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('CONFLICT');
    // 비멤버 관리자에게 비공개 채널은 없는 것과 같다
    expect((await bob.api('POST', W(`/channels/${cid}/make-private`))).status).toBe(404);
    expect((await alice.api('POST', W(`/channels/${cid}/make-public`))).status).toBe(404);
    expect((await alice.api('POST', W(`/channels/${uuidv7()}/make-private`))).status).toBe(404);
  });
});

describe('CH-08 음소거 · NOTI-03 대화방별 알림', () => {
  it('CH-08 음소거·알림 설정을 바꾸면 bootstrap에 반영되고 channel.prefs_updated가 본인에게 기록된다', async () => {
    const c = await newChannel(alice, 'prefs-test', 'public', [carol.userId]);
    const since = await eventSeq();
    const r = await carol.api('PATCH', W(`/channels/${c.id}/me`), { muted: true });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ channelId: c.id, muted: true, notify: 'default' });
    const n = await carol.api('PATCH', W(`/channels/${c.id}/me`), { notify: 'mentions' });
    expect(n.body).toEqual({ channelId: c.id, muted: true, notify: 'mentions' });
    expect(await sidebarOf(carol, c.id)).toMatchObject({ muted: true, notify: 'mentions' });
    // 다른 사람의 설정에는 영향이 없다
    expect(await sidebarOf(alice, c.id)).toMatchObject({ muted: false, notify: 'default' });
    const evs = await eventsOf('channel.prefs_updated', carol.userId, since);
    expect(evs.map((e) => e.payload)).toEqual([
      { channelId: c.id, muted: true, notify: 'default' },
      { channelId: c.id, muted: true, notify: 'mentions' },
    ]);
    // 같은 값을 다시 보내면 이벤트를 내지 않는다
    await carol.api('PATCH', W(`/channels/${c.id}/me`), { muted: true });
    expect(await eventsOf('channel.prefs_updated', carol.userId, since)).toHaveLength(2);
  });

  it('NOTI-03 빈 요청·허용하지 않는 값은 400, 활성 멤버가 아니면 404', async () => {
    const c = await newChannel(alice, 'prefs-guard');
    const priv = await newChannel(alice, 'prefs-guard-private', 'private');
    expect((await alice.api('PATCH', W(`/channels/${c.id}/me`), {})).status).toBe(400);
    expect((await alice.api('PATCH', W(`/channels/${c.id}/me`), { notify: 'loud' })).status).toBe(
      400,
    );
    // 공개 채널이라도 참여하지 않았으면 설정할 대상이 없다
    expect((await dan.api('PATCH', W(`/channels/${c.id}/me`), { muted: true })).status).toBe(404);
    expect((await dan.api('PATCH', W(`/channels/${priv.id}/me`), { muted: true })).status).toBe(
      404,
    );
    expect((await dan.api('PATCH', W(`/channels/${uuidv7()}/me`), { muted: true })).status).toBe(
      404,
    );
  });
});

describe('WS-02 레일 요약 · NOTI-01 전체 읽음', () => {
  let erin: Session;
  beforeAll(async () => {
    erin = await login(h, 'erin');
  });

  it('WS-02 워크스페이스 목록에 안 읽음 점과 멘션 수를 함께 준다', async () => {
    const list = (await erin.api('GET', '/workspaces')).body;
    expect(list.length).toBeGreaterThan(0);
    for (const w of list) {
      const boot = (await erin.api('GET', `/workspaces/${w.id}/bootstrap`)).body;
      // 레일 멘션 수 = 사이드바에 보이는 대화방의 멘션 합 (음소거 포함)
      expect(w.mentionCount).toBe(
        boot.channels.reduce((n: number, c: { mentionCount: number }) => n + c.mentionCount, 0),
      );
      expect(w.hasUnread).toBe(
        boot.channels.some((c: { hasUnread: boolean; muted: boolean }) => c.hasUnread && !c.muted),
      );
    }
  });

  it('NOTI-01 전체 읽음: 모든 대화방을 끝까지 읽고 멘션을 비우며, 바뀐 대화방만 이벤트로 알린다', async () => {
    const c = await newChannel(alice, 'read-all-test', 'public', [erin.userId]);
    await send(alice, c.id, '전체 읽음 전');
    expect((await sidebarOf(erin, c.id)).hasUnread).toBe(true);
    const since = await eventSeq();
    const r = await erin.api('POST', W('/read-all'));
    expect(r.status).toBe(200);
    const hit = r.body.channels.find((x: { channelId: string }) => x.channelId === c.id);
    expect(hit).toMatchObject({ mentionCount: 0 });
    expect(hit.lastReadSeq).toBe((await sidebarOf(erin, c.id)).lastSeq);
    const boot = (await erin.api('GET', W('/bootstrap'))).body;
    expect(
      boot.channels.filter(
        (x: { hasUnread: boolean; mentionCount: number }) => x.hasUnread || x.mentionCount > 0,
      ),
    ).toEqual([]);
    expect(await rail(erin)).toMatchObject({ hasUnread: false, mentionCount: 0 });
    const evs = await eventsOf('read_state.updated', erin.userId, since);
    expect(evs.map((e) => e.payload.channelId).sort()).toEqual(
      r.body.channels.map((x: { channelId: string }) => x.channelId).sort(),
    );
    // 이미 다 읽었으면 바뀐 것도, 이벤트도 없다
    expect((await erin.api('POST', W('/read-all'))).body.channels).toEqual([]);
    expect(await eventsOf('read_state.updated', erin.userId, since)).toHaveLength(evs.length);
  });

  it('WS-02 CH-08 음소거한 대화방의 안 읽음은 레일 점에 넣지 않는다', async () => {
    const c = await newChannel(alice, 'rail-mute-test', 'public', [erin.userId]);
    await erin.api('POST', W('/read-all'));
    expect((await rail(erin)).hasUnread).toBe(false);
    await send(alice, c.id, '레일 점');
    expect((await rail(erin)).hasUnread).toBe(true);
    await erin.api('PATCH', W(`/channels/${c.id}/me`), { muted: true });
    expect((await rail(erin)).hasUnread).toBe(false);
    expect((await sidebarOf(erin, c.id)).hasUnread).toBe(true); // 사이드바에는 그대로 (흐리게 표시는 웹)
    await erin.api('PATCH', W(`/channels/${c.id}/me`), { muted: false });
    expect((await rail(erin)).hasUnread).toBe(true);
    // 보관된 대화방도 점에 넣지 않는다
    await alice.api('POST', W(`/channels/${c.id}/archive`));
    expect((await rail(erin)).hasUnread).toBe(false);
  });

  it('WS-02 보관된 대화방·나간 대화방의 멘션은 레일 수에 넣지 않고, 음소거 대화방의 멘션은 센다', async () => {
    await erin.api('POST', W('/read-all'));
    expect((await rail(erin)).mentionCount).toBe(0);
    const mention = async (cid: string) => {
      const m = (await send(alice, cid, '@erin 확인')).body;
      // 멘션 인박스는 MSG-03 Worker가 채운다. 여기서는 행을 직접 넣는다
      await h.conn.pool.query(
        `INSERT INTO mention_inbox (user_id, message_id, workspace_id, channel_id, seq)
         VALUES ($1, $2, $3, $4, $5)`,
        [erin.userId, m.id, wid, cid, m.seq],
      );
    };
    const muted = await newChannel(alice, 'rail-mention-muted', 'public', [erin.userId]);
    const archived = await newChannel(alice, 'rail-mention-archived', 'public', [erin.userId]);
    const left = await newChannel(alice, 'rail-mention-left', 'public', [erin.userId]);
    await Promise.all([mention(muted.id), mention(archived.id), mention(left.id)]);
    expect((await rail(erin)).mentionCount).toBe(3);

    await erin.api('PATCH', W(`/channels/${muted.id}/me`), { muted: true });
    expect(await rail(erin)).toMatchObject({ mentionCount: 3 }); // 멘션은 음소거를 뚫는다
    expect((await alice.api('POST', W(`/channels/${archived.id}/archive`))).status).toBe(200);
    expect((await rail(erin)).mentionCount).toBe(2);
    expect(
      (await erin.api('DELETE', W(`/channels/${left.id}/members/${erin.userId}`))).status,
    ).toBe(204);
    const r = await rail(erin);
    expect(r.mentionCount).toBe(1);
    expect(r.hasUnread).toBe(false); // 음소거한 대화방의 안 읽음은 점에 넣지 않는다 (규칙 그대로)
  });
});

describe('NOTI-01 여기부터 안 읽음으로 표시', () => {
  it('NOTI-01 안 읽음으로 표시하면 읽음 위치가 seq - 1로 되돌아가고 본인에게 read_state.updated가 기록된다', async () => {
    const c = await newChannel(alice, 'unread-mark', 'public', [carol.userId]);
    const m1 = (await send(alice, c.id, '첫째')).body;
    const m2 = (await send(alice, c.id, '둘째')).body;
    await carol.api('POST', W(`/channels/${c.id}/read`), { seq: m2.seq });
    const since = await eventSeq();
    const r = await carol.api('POST', W(`/channels/${c.id}/unread`), { seq: m1.seq });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ channelId: c.id, lastReadSeq: m1.seq - 1, mentionCount: 0 });
    expect(await sidebarOf(carol, c.id)).toMatchObject({
      lastReadSeq: m1.seq - 1,
      hasUnread: true,
    });
    const evs = await eventsOf('read_state.updated', carol.userId, since);
    expect(evs.map((e) => e.payload)).toEqual([r.body]);
    // 같은 위치로 다시 표시하면 이벤트가 없다
    await carol.api('POST', W(`/channels/${c.id}/unread`), { seq: m1.seq });
    expect(await eventsOf('read_state.updated', carol.userId, since)).toHaveLength(1);
    // 기존 /read는 그대로 앞으로만 이동한다
    expect(
      (await carol.api('POST', W(`/channels/${c.id}/read`), { seq: m2.seq })).body.lastReadSeq,
    ).toBe(m2.seq);
  });

  it('NOTI-01 안 읽음 위치는 0 이상, 채널 마지막 seq 이하로 맞추고, 잘못된 값은 400, 멤버가 아니면 404', async () => {
    const c = await newChannel(alice, 'unread-clamp', 'public', [carol.userId]);
    const m = (await send(alice, c.id, 'x')).body;
    const un = (seq: unknown, s: Session = carol) =>
      s.api('POST', W(`/channels/${c.id}/unread`), { seq });
    expect((await un(1)).body.lastReadSeq).toBe(0);
    expect((await un(999_999)).body.lastReadSeq).toBe(m.seq);
    expect((await un(0)).status).toBe(400);
    expect((await un(-1)).status).toBe(400);
    expect((await un('3')).status).toBe(400);
    expect((await un(1, dan)).status).toBe(404); // 공개 채널이지만 참여하지 않음
  });

  it('NOTI-01 되돌린 구간의 멘션 뱃지는 복원하지 않는다', async () => {
    const c = await newChannel(alice, 'unread-mention', 'public', [carol.userId]);
    const m = (await send(alice, c.id, '@carol 확인')).body;
    // 멘션 인박스는 MSG-03 Worker가 채운다. 여기서는 행을 직접 넣는다
    await h.conn.pool.query(
      `INSERT INTO mention_inbox (user_id, message_id, workspace_id, channel_id, seq)
       VALUES ($1, $2, $3, $4, $5)`,
      [carol.userId, m.id, wid, c.id, m.seq],
    );
    expect((await sidebarOf(carol, c.id)).mentionCount).toBe(1);
    await carol.api('POST', W(`/channels/${c.id}/read`), { seq: m.seq });
    const r = await carol.api('POST', W(`/channels/${c.id}/unread`), { seq: m.seq });
    expect(r.body).toMatchObject({ lastReadSeq: m.seq - 1, mentionCount: 0 });
    expect(await sidebarOf(carol, c.id)).toMatchObject({ hasUnread: true, mentionCount: 0 });
  });
});

describe('보안 검토 회귀: 문서 크기 · 편집 한도 · 경쟁 조건 · 쓰기 한도', () => {
  /** 글자 하나 + 빈 목록 수만 개 (~900KB) */
  const hugeDoc = () => {
    const content: unknown[] = [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }];
    for (let i = 0; i < 1999; i++)
      content.push({
        type: 'paragraph',
        content: Array.from({ length: 19 }, () => ({ type: 'bulletList' })),
      });
    return { type: 'doc', content };
  };
  const systemMessages = async (cid: string, systemType: string) =>
    (
      await h.conn.pool.query(
        'SELECT count(*)::int AS n FROM messages WHERE workspace_id = $1 AND channel_id = $2 AND system_type = $3',
        [wid, cid, systemType],
      )
    ).rows[0].n as number;

  it('MSG-02 본문이 한 글자라도 직렬화가 큰(약 900KB) 문서는 전송·편집 모두 400', async () => {
    const c = await newChannel(alice, 'huge-doc');
    const big = hugeDoc();
    expect(JSON.stringify(big).length).toBeGreaterThan(800_000);
    expect((await sendDoc(alice, c.id, big)).status).toBe(400);
    const m = (await send(alice, c.id, '작은 메시지')).body;
    expect((await alice.api('PATCH', W(`/messages/${m.id}`), { contentJson: big })).status).toBe(
      400,
    );
  });

  it('MSG-05 ADM-04 메시지 편집도 사용자당 초당 5건으로 제한한다', async () => {
    const c = await newChannel(alice, 'edit-rate');
    const m = (await send(alice, c.id, '원문')).body;
    await h.conn.redis.del(`rl:msg-edit:${alice.userId}`);
    const rs = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        alice.api('PATCH', W(`/messages/${m.id}`), { contentJson: doc(`편집 ${i}`) }),
      ),
    );
    expect(rs.filter((r) => r.status === 429).length).toBeGreaterThan(0);
    expect(rs.find((r) => r.status === 429)!.headers['retry-after']).toBeDefined();
    await h.conn.redis.del(`rl:msg-edit:${alice.userId}`);
  });

  it('CH-03 같은 공개 채널에 동시에 참여해도 인원 수와 시스템 메시지는 한 번만 반영된다', async () => {
    const c = await newChannel(alice, 'race-join');
    const rs = await Promise.all([
      dan.api('POST', W(`/channels/${c.id}/join`)),
      dan.api('POST', W(`/channels/${c.id}/join`)),
      dan.api('POST', W(`/channels/${c.id}/join`)),
    ]);
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
    expect((await alice.api('GET', W(`/channels/${c.id}`))).body.memberCount).toBe(2);
    expect(await systemMessages(c.id, 'member_joined')).toBe(2); // 만든 사람 + dan
  });

  it('CH-04 동시에 두 번 나가도 인원 수와 시스템 메시지는 한 번만 반영된다', async () => {
    const c = await newChannel(alice, 'race-leave', 'public', [carol.userId]);
    const rs = await Promise.all([
      carol.api('DELETE', W(`/channels/${c.id}/members/${carol.userId}`)),
      carol.api('DELETE', W(`/channels/${c.id}/members/${carol.userId}`)),
    ]);
    expect(rs.every((r) => r.status === 204 || r.status === 404)).toBe(true);
    expect((await alice.api('GET', W(`/channels/${c.id}`))).body.memberCount).toBe(1);
    expect(await systemMessages(c.id, 'member_left')).toBe(1);
  });

  it('CH-05 동시에 두 번 보관해도 시스템 메시지와 이벤트는 한 번만 남는다', async () => {
    const c = await newChannel(alice, 'race-archive');
    const since = await eventSeq();
    const rs = await Promise.all([
      alice.api('POST', W(`/channels/${c.id}/archive`)),
      alice.api('POST', W(`/channels/${c.id}/archive`)),
    ]);
    expect(rs.map((r) => r.status)).toEqual([200, 200]);
    expect(await systemMessages(c.id, 'archived')).toBe(1);
    const { rows } = await h.conn.pool.query(
      `SELECT count(*)::int AS n FROM events WHERE workspace_id = $1 AND type = 'channel.archived' AND seq > $2`,
      [wid, since],
    );
    expect(rows[0].n).toBe(1);
  });

  it('CH-02 비공개로 바뀐 직후의 주제 변경 이벤트는 워크스페이스 전체가 아니라 멤버에게만 간다', async () => {
    const c = await newChannel(alice, 'race-topic', 'public', [carol.userId]);
    await alice.api('POST', W(`/channels/${c.id}/make-private`));
    const since = await eventSeq();
    await carol.api('PATCH', W(`/channels/${c.id}`), { topic: '비공개 주제' });
    const { rows } = await h.conn.pool.query(
      `SELECT audience_kind FROM events WHERE workspace_id = $1 AND type = 'channel.updated' AND seq > $2`,
      [wid, since],
    );
    expect(rows.map((r) => r.audience_kind)).toEqual(['channel']);
  });

  it('ADM-04 채널 생성, DM 열기, 멤버 추가, 워크스페이스 생성은 사용자별로 제한한다', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++)
      statuses.push(
        (await carol.api('POST', W('/channels'), { name: `limit-${i}`, type: 'private' })).status,
      );
    expect(statuses.slice(0, 20).every((x) => x === 201)).toBe(true);
    expect(statuses[20]).toBe(429);

    const dms: number[] = [];
    for (let i = 0; i < 31; i++)
      dms.push((await carol.api('POST', W('/conversations/dm'), { userIds: [dan.userId] })).status);
    expect(dms[30]).toBe(429);

    const ws: number[] = [];
    for (let i = 0; i < 6; i++)
      ws.push((await dan.api('POST', '/workspaces', { name: 'x', slug: `limit-ws-${i}` })).status);
    expect(ws.slice(0, 5).every((x) => x === 201)).toBe(true);
    expect(ws[5]).toBe(429);
  });
});
