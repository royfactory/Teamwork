import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  connectWs,
  doc,
  login,
  resetWriteLimits,
  startHarness,
  type Harness,
  type Session,
} from './harness.js';

// CH-06 마지막 AC (08 D-CH06): 비활성화된(ADM-02)·나간(WS-06) 멤버와의 1:1 DM은 읽기 전용.
// 시드: sae-a는 alice 소유자. dave는 비활성화, erin은 나가기·재가입, frank는 그룹 DM 상대

let h: Harness;
let alice: Session;
let dave: Session;
let erin: Session;
let frank: Session;
let wid: string;

const W = (p = '') => `/workspaces/${wid}${p}`;
const relogin = async (handle: string) => {
  await h.conn.redis.del('rl:login-ip:127.0.0.1');
  return login(h, handle);
};
const post = async (s: Session, cid: string, body: Record<string, unknown> = {}) => {
  await h.conn.redis.del(`rl:msg:${s.userId}`);
  return s.api('POST', W(`/channels/${cid}/messages`), {
    clientMsgId: uuidv7(),
    contentJson: doc('안녕하세요'),
    ...body,
  });
};
const sent = async (s: Session, cid: string, body: Record<string, unknown> = {}) => {
  const r = await post(s, cid, body);
  if (r.status !== 201) throw new Error(`send ${r.status} ${JSON.stringify(r.body)}`);
  return (r.body.message ?? r.body) as { id: string };
};
const openDm = async (s: Session, userIds: string[]) => {
  const r = await s.api('POST', W('/conversations/dm'), { userIds });
  if (r.status >= 300) throw new Error(`dm ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as { id: string; type: string; readOnlyReason: string | null };
};
const setStatus = (target: string, status: 'active' | 'deactivated') =>
  alice.api('PATCH', W(`/members/${target}`), { status });
const eventSeq = async () =>
  Number(
    (
      await h.conn.pool.query<{ last_seq: string }>(
        'SELECT last_seq FROM workspace_event_counters WHERE workspace_id = $1',
        [wid],
      )
    ).rows[0]!.last_seq,
  );
const channelUpdates = async (since: number, cid: string) =>
  (
    await h.conn.pool.query<{ payload: any; audience_kind: string; audience_id: string | null }>(
      `SELECT payload, audience_kind, audience_id FROM events
        WHERE workspace_id = $1 AND seq > $2 AND type = 'channel.updated' ORDER BY seq`,
      [wid, since],
    )
  ).rows.filter((r) => r.payload.channel.id === cid);
const bootDm = async (s: Session, cid: string) =>
  ((await s.api('GET', W('/bootstrap'))).body.channels as any[]).find((c) => c.id === cid);
const readOnlyError = (r: { status: number; body: any }, reason: string) => {
  expect(r.status).toBe(403);
  expect(r.body.error).toMatchObject({ code: 'CONVERSATION_READ_ONLY', details: { reason } });
};
async function uploadFile(s: Session) {
  const body = Buffer.from('ch06 첨부');
  const prep = await s.api('POST', W('/files'), {
    name: 'ch06.txt',
    size: body.length,
    mime: 'text/plain',
  });
  if (prep.status !== 201) throw new Error(`prepare ${prep.status}`);
  const put = await fetch(prep.body.upload.url, {
    method: 'PUT',
    headers: prep.body.upload.headers,
    body,
  });
  if (!put.ok) throw new Error(`put ${put.status}`);
  const done = await s.api('POST', W(`/files/${prep.body.file.id}/complete`));
  if (done.status !== 200) throw new Error(`complete ${done.status}`);
  return done.body.id as string;
}

beforeAll(async () => {
  h = await startHarness();
  [alice, dave, erin, frank] = await Promise.all([
    login(h, 'alice'),
    login(h, 'dave'),
    login(h, 'erin'),
    login(h, 'frank'),
  ]);
  const list = (await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>;
  wid = list.find((w) => w.slug === 'sae-a')!.id;
});
afterAll(async () => h?.close());
beforeEach(async () => {
  if (!h) return;
  await resetWriteLimits(h);
  await h.conn.redis.del('rl:login-ip:127.0.0.1');
});

describe('CH-06 비활성화된 멤버와의 1:1 DM은 읽기 전용', () => {
  let dm: string;
  let group: string;
  let self: string;
  let daveMsg: string;
  let myMsg: string;
  let myOther: string;

  beforeAll(async () => {
    dm = (await openDm(alice, [dave.userId])).id;
    group = (await openDm(alice, [dave.userId, frank.userId])).id;
    self = (await openDm(alice, [])).id;
    daveMsg = (await sent(dave, dm)).id;
    myMsg = (await sent(alice, dm)).id;
    myOther = (await sent(alice, dm)).id;
    const add = await alice.api('PUT', W(`/messages/${daveMsg}/reactions/${'thumbsup'}`));
    expect(add.status).toBe(200);
  });

  it('CH-06 비활성화하면 상대에게 channel.updated(readOnlyReason=peer_deactivated)가 가고 bootstrap·GET에도 실린다', async () => {
    expect((await bootDm(alice, dm)).readOnlyReason).toBeNull();
    const ws = await connectWs(h, alice);
    const since = await eventSeq();
    expect((await setStatus(dave.userId, 'deactivated')).status).toBe(200);
    const frame = await ws.waitFor(
      (f) => f.t === 'event' && f.type === 'channel.updated' && f.data.channel.id === dm,
    );
    expect(frame.data.channel).toMatchObject({
      id: dm,
      type: 'dm',
      readOnlyReason: 'peer_deactivated',
    });
    ws.close();
    const ev = await channelUpdates(since, dm);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ audience_kind: 'channel', audience_id: dm });
    // 그룹 DM·나에게 보내기는 이벤트도 없고 값도 null
    expect(await channelUpdates(since, group)).toEqual([]);
    expect((await bootDm(alice, dm)).readOnlyReason).toBe('peer_deactivated');
    expect((await bootDm(alice, group)).readOnlyReason).toBeNull();
    expect((await bootDm(alice, self)).readOnlyReason).toBeNull();
    expect((await alice.api('GET', W(`/channels/${dm}`))).body.readOnlyReason).toBe(
      'peer_deactivated',
    );
  });

  it('CH-06 새 메시지는 403 CONVERSATION_READ_ONLY', async () => {
    readOnlyError(await post(alice, dm), 'peer_deactivated');
  });

  it('CH-06 스레드 답글도 403', async () => {
    readOnlyError(await post(alice, dm, { threadRootId: daveMsg }), 'peer_deactivated');
    readOnlyError(
      await post(alice, dm, { threadRootId: daveMsg, alsoSendToChannel: true }),
      'peer_deactivated',
    );
  });

  it('CH-06 내 메시지 편집도 403 (본문은 그대로)', async () => {
    const r = await alice.api('PATCH', W(`/messages/${myMsg}`), { contentJson: doc('고침') });
    readOnlyError(r, 'peer_deactivated');
    const m = (await alice.api('GET', W(`/messages/${myMsg}`))).body;
    expect(m.editedAt).toBeNull();
  });

  it('CH-06 리액션 추가는 403, 내 리액션 취소는 된다', async () => {
    const e = 'tada';
    readOnlyError(
      await alice.api('PUT', W(`/messages/${daveMsg}/reactions/${e}`)),
      'peer_deactivated',
    );
    const off = await alice.api('DELETE', W(`/messages/${daveMsg}/reactions/${'thumbsup'}`));
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ reactedByMe: false, count: 0 });
  });

  it('CH-06 파일 첨부도 403이고 파일은 붙지 않은 채로 남는다', async () => {
    const fid = await uploadFile(alice);
    readOnlyError(
      await post(alice, dm, {
        contentJson: { type: 'doc', content: [{ type: 'paragraph' }] },
        fileIds: [fid],
      }),
      'peer_deactivated',
    );
    const f = await h.conn.pool.query<{ message_id: string | null }>(
      'SELECT message_id FROM files WHERE id = $1',
      [fid],
    );
    expect(f.rows[0]!.message_id).toBeNull();
    // 다른 대화방에는 그대로 붙일 수 있다
    expect((await post(alice, self, { fileIds: [fid] })).status).toBe(201);
  });

  it('CH-06 읽기(목록·단건)와 내 메시지 삭제는 된다', async () => {
    const list = await alice.api('GET', W(`/channels/${dm}/messages`));
    expect(list.status).toBe(200);
    expect(list.body.messages.map((m: any) => m.id)).toEqual(
      expect.arrayContaining([daveMsg, myMsg, myOther]),
    );
    expect((await alice.api('GET', W(`/messages/${daveMsg}`))).status).toBe(200);
    expect((await alice.api('DELETE', W(`/messages/${myOther}`))).status).toBe(204);
  });

  it('CH-06 그룹 DM과 나에게 보내기는 영향이 없다', async () => {
    expect((await post(alice, group)).status).toBe(201);
    expect((await post(frank, group)).status).toBe(201);
    expect((await post(alice, self)).status).toBe(201);
  });

  it('CH-06 다시 활성화하면 channel.updated(readOnlyReason=null)가 가고 다시 보낼 수 있다', async () => {
    const since = await eventSeq();
    expect((await setStatus(dave.userId, 'active')).status).toBe(200);
    const ev = await channelUpdates(since, dm);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload.channel.readOnlyReason).toBeNull();
    expect((await bootDm(alice, dm)).readOnlyReason).toBeNull();
    expect((await post(alice, dm)).status).toBe(201);
    const back = await relogin('dave');
    expect((await post(back, dm)).status).toBe(201);
    expect(
      (await alice.api('PATCH', W(`/messages/${myMsg}`), { contentJson: doc('고침') })).status,
    ).toBe(200);
  });
});

describe('CH-06 워크스페이스를 나간 멤버와의 1:1 DM도 읽기 전용 (같은 원칙)', () => {
  it('CH-06 나가면 peer_left로 읽기 전용, 다시 초대로 들어오면 쓸 수 있다', async () => {
    const dm = (await openDm(alice, [erin.userId])).id;
    await sent(erin, dm);
    let since = await eventSeq();
    expect((await erin.api('POST', W('/leave'))).status).toBe(204);
    let ev = await channelUpdates(since, dm);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload.channel.readOnlyReason).toBe('peer_left');
    expect((await bootDm(alice, dm)).readOnlyReason).toBe('peer_left');
    readOnlyError(await post(alice, dm), 'peer_left');
    expect((await alice.api('GET', W(`/channels/${dm}/messages`))).status).toBe(200);

    const link = (await alice.api('POST', W('/invite-links'), { expiresIn: '1d', maxUses: null }))
      .body;
    since = await eventSeq();
    expect((await erin.api('POST', `/invites/${link.token}/accept`)).status).toBe(200);
    ev = await channelUpdates(since, dm);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload.channel.readOnlyReason).toBeNull();
    expect((await bootDm(alice, dm)).readOnlyReason).toBeNull();
    expect((await post(alice, dm)).status).toBe(201);
  });
});
