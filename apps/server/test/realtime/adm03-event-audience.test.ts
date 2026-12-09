import { EVENT_TYPES, type EventType } from '@weave/shared';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectWs,
  doc,
  login,
  startHarness,
  waitForJobs,
  type Harness,
  type Session,
} from '../integration/harness.js';

/*
 * ADM-03 "모든 WebSocket 이벤트에서 워크스페이스 멤버십과 대화방 접근 권한을 서버가 검사한다"
 *
 * 이벤트 카탈로그(EVENT_PAYLOADS)의 **모든 종류**를 실제 REST 쓰기로 한 번씩 만들고,
 *  1) events 테이블에 기록된 audience가 기대값(비공개 채널 / 본인 / 워크스페이스)인지
 *  2) 받아야 할 연결은 받고, 받으면 안 되는 연결(대화방 비멤버, 다른 사용자, 워크스페이스 비멤버)은 받지 않는지
 * 를 **실시간 경로**와 **재연결 재전송 경로** 둘 다에서 확인한다. 둘 다 같은 admitEvent 필터를 쓴다(realtime/replay).
 * 카탈로그에 새 이벤트를 추가하고 아래 CASES에 넣지 않으면 실패한다.
 *
 * 등장인물 (weave-dev): alice(A, 행위자, 비공개 채널 P 멤버), bob(B, P 멤버, 본인 이벤트 대상),
 * carol(S, 워크스페이스 멤버지만 P 비멤버), mia(O, weave-dev 비멤버)
 */

let h: Harness;
let A: Session;
let B: Session;
let S: Session;
let O: Session;
let wid: string;
let P: string; // 비공개 채널
let root: string; // P의 루트 메시지
const uid: Record<string, string> = {};

type Viewer = 'A' | 'B' | 'S' | 'O';
type Aud = 'channel' | 'user' | 'workspace';
interface Case {
  audience: Aud;
  /** audience_id 기대값 (channel → P, user → bob) */
  audienceId?: () => string;
  receive: Viewer[];
  deny: Viewer[];
  /** 기존 테스트 중 이 이벤트의 대상 필터를 다룬 것 */
  ref: string;
}
const CH: Pick<Case, 'audience' | 'receive' | 'deny'> & { audienceId: () => string } = {
  audience: 'channel',
  audienceId: () => P,
  receive: ['A', 'B'],
  deny: ['S', 'O'],
};
const ME: Pick<Case, 'audience' | 'receive' | 'deny'> & { audienceId: () => string } = {
  audience: 'user',
  audienceId: () => B.userId,
  receive: ['B'],
  deny: ['A', 'S', 'O'],
};
const WS: Pick<Case, 'audience' | 'receive' | 'deny'> = {
  audience: 'workspace',
  receive: ['A', 'B', 'S'],
  deny: ['O'],
};

const CASES: Record<EventType, Case> = {
  'message.created': {
    ...CH,
    ref: 'gateway.test.ts "ADM-03 비공개 채널 이벤트는 멤버가 아니면 받지 못한다"',
  },
  'message.updated': { ...CH, ref: '(새로 추가)' },
  'message.deleted': { ...CH, ref: '(새로 추가)' },
  // 공개 채널만 워크스페이스 전체에 알린다. 비공개 채널 생성은 channel.created를 내지 않는다(아래 별도 검사)
  'channel.created': { ...WS, ref: '(새로 추가) + 비공개 채널은 member_joined만' },
  'channel.updated': {
    ...CH,
    ref: 'gateway.test.ts "CH-02 비공개로 바꾼 채널의 channel.updated는 멤버에게만"',
  },
  'channel.archived': { ...CH, ref: '(새로 추가)' },
  'channel.unarchived': { ...CH, ref: '(새로 추가)' },
  'channel.member_joined': {
    ...CH,
    ref: 'gateway.test.ts "CH-04 새로 추가된 멤버는 member_joined부터"',
  },
  'channel.member_left': { ...CH, ref: 'gateway.test.ts "CH-04 나간 사람은 member_left까지"' },
  'read_state.updated': {
    ...ME,
    ref: 'gateway.test.ts "NOTI-01 read_state.updated는 본인의 다른 기기에만"',
  },
  'channel.prefs_updated': {
    ...ME,
    ref: 'gateway.test.ts "CH-08 channel.prefs_updated는 본인의 다른 기기에만"',
  },
  'user.updated': {
    ...WS,
    ref: 'gateway.test.ts "AUTH-06 프로필을 바꾸면 같은 워크스페이스 멤버에게"',
  },
  'me.updated': {
    ...ME,
    ref: 'ux07-locale.test.ts "UX-07 locale을 바꾸면 본인의 다른 기기에만 me.updated"',
  },
  'reaction.added': {
    ...CH,
    ref: 'm2-realtime.test.ts "MSG-07 THR-02 리액션과 스레드 요약은 대화방 멤버에게"',
  },
  'reaction.removed': { ...CH, ref: '(새로 추가)' },
  'thread.updated': { ...CH, ref: 'm2-realtime.test.ts "MSG-07 THR-02 …"' },
  'thread_follow.updated': { ...ME, ref: '(새로 추가)' },
  'thread_read.updated': { ...ME, ref: '(새로 추가)' },
  'activity.created': {
    ...ME,
    ref: 'm2-realtime.test.ts "MSG-03 멘션되면 … activity.created" (수신만, 비대상은 새로 추가)',
  },
  'activity.read': { ...ME, ref: '(새로 추가)' },
  'draft.updated': { ...ME, ref: 'm2-realtime.test.ts "MSG-10 임시 저장은 본인의 다른 기기에만"' },
  'member.joined': { ...WS, ref: 'm2-realtime.test.ts "WS-03 초대를 수락하면 … member.joined"' },
  'workspace.updated': { ...WS, ref: 'adm.test.ts WS-05 (기록만), 전달은 새로 추가' },
  'member.role_changed': { ...WS, ref: 'adm.test.ts ADM-01 (기록만), 전달은 새로 추가' },
  'member.deactivated': {
    ...WS,
    ref: 'adm.test.ts ADM-02 (본인 구독 해제), 비멤버 차단은 새로 추가',
  },
  'member.reactivated': { ...WS, ref: '(새로 추가)' },
  'member.left': { ...WS, ref: 'adm.test.ts WS-06 (본인 구독 해제), 비멤버 차단은 새로 추가' },
};

const clearLimits = async () => {
  const keys = await h.conn.redis.keys('rl:*');
  if (keys.length) await h.conn.redis.del(...keys);
};
const W = (p: string) => `/workspaces/${wid}${p}`;
const lastSeq = async () =>
  Number(
    (
      await h.conn.pool.query(
        'SELECT last_seq FROM workspace_event_counters WHERE workspace_id = $1',
        [wid],
      )
    ).rows[0].last_seq,
  );
const ok = async (p: Promise<{ status: number; body: any }>, what: string) => {
  const r = await p;
  if (r.status >= 300) throw new Error(`${what} ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const send = async (s: Session, cid: string, content: unknown, extra: object = {}) => {
  await clearLimits();
  return ok(
    s.api('POST', W(`/channels/${cid}/messages`), {
      clientMsgId: uuidv7(),
      contentJson: content,
      ...extra,
    }),
    'send',
  );
};

/** 이벤트 종류별로 그 쓰기가 만든 seq 구간 */
const ranges = new Map<EventType, [number, number]>();
let privateCreateRange: [number, number];
let privateChannel2 = '';
let checkpoint = 0;
type Conn = Awaited<ReturnType<typeof connectWs>>;
const live: Partial<Record<Viewer, Conn>> = {};
const replayed: Partial<Record<Viewer, any[]>> = {};
const liveFrames: Partial<Record<Viewer, any[]>> = {};
let eventRows: Array<{
  seq: number;
  type: string;
  audience_kind: string;
  audience_id: string | null;
}> = [];

async function step(type: EventType, fn: () => Promise<unknown>) {
  await clearLimits();
  const lo = await lastSeq();
  await fn();
  await waitForJobs(h, 10_000);
  ranges.set(type, [lo, await lastSeq()]);
}

beforeAll(async () => {
  h = await startHarness();
  await h.conn.redis.del('rl:login-ip:127.0.0.1');
  [A, B, S, O] = await Promise.all([
    login(h, 'alice'),
    login(h, 'bob'),
    login(h, 'carol'),
    login(h, 'mia'),
  ]);
  wid = ((await A.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>).find(
    (w) => w.slug === 'weave-dev',
  )!.id;
  for (const x of ['erin', 'frank', 'grace', 'noah']) {
    uid[x] = (
      await h.conn.pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [
        `${x}@sae-a.test`,
      ])
    ).rows[0]!.id;
  }
  P = (
    await ok(
      A.api('POST', W('/channels'), {
        name: `adm03-ev-${Date.now().toString(36)}`,
        type: 'private',
        memberIds: [B.userId],
      }),
      'P',
    )
  ).id;
  root = (await send(A, P, doc('루트'))).id;
  checkpoint = await lastSeq();
  const cursors = { [wid]: checkpoint };
  for (const [v, s] of [
    ['A', A],
    ['B', B],
    ['S', S],
    ['O', O],
  ] as const) {
    await clearLimits();
    live[v] = await connectWs(h, s, cursors);
  }

  // ── 이벤트마다 쓰기 하나 (비공개 채널 P, 대상 사용자 bob)
  let mid = '';
  await step('message.created', async () => {
    mid = (await send(A, P, doc('비밀 메시지'))).id;
  });
  await step('message.updated', () =>
    ok(A.api('PATCH', W(`/messages/${mid}`), { contentJson: doc('비밀 편집') }), 'edit'),
  );
  await step('reaction.added', () =>
    ok(A.api('PUT', W(`/messages/${root}/reactions/eyes`)), 'react'),
  );
  await step('reaction.removed', () =>
    ok(A.api('DELETE', W(`/messages/${root}/reactions/eyes`)), 'unreact'),
  );
  await step('thread.updated', () => send(A, P, doc('답글'), { threadRootId: root }));
  await step('message.deleted', () => ok(A.api('DELETE', W(`/messages/${mid}`)), 'delete'));
  await step('channel.updated', () =>
    ok(A.api('PATCH', W(`/channels/${P}`), { topic: '비밀 주제' }), 'topic'),
  );
  await step('channel.member_joined', () =>
    ok(A.api('POST', W(`/channels/${P}/members`), { userIds: [uid.erin] }), 'add'),
  );
  await step('channel.member_left', () =>
    ok(A.api('DELETE', W(`/channels/${P}/members/${uid.erin}`)), 'remove'),
  );
  await step('read_state.updated', () =>
    ok(B.api('POST', W(`/channels/${P}/read`), { seq: 1 }), 'read'),
  );
  await step('channel.prefs_updated', () =>
    ok(B.api('PATCH', W(`/channels/${P}/me`), { muted: true }), 'mute'),
  );
  await step('thread_follow.updated', () =>
    ok(B.api('PUT', W(`/threads/${root}/follow`)), 'follow'),
  );
  // 팔로우할 때 읽음 위치가 현재 답글로 잡히므로, 새 답글을 하나 더 달고 거기까지 읽는다
  const reply2 = await send(A, P, doc('답글 2'), { threadRootId: root });
  await step('thread_read.updated', () =>
    ok(B.api('POST', W(`/threads/${root}/read`), { seq: reply2.seq }), 'thread read'),
  );
  await step('activity.created', () =>
    send(A, P, {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'mention', attrs: { kind: 'user', userId: B.userId } }],
        },
      ],
    }),
  );
  await step('activity.read', () =>
    ok(B.api('POST', W('/activity/read'), { all: true }), 'act read'),
  );
  await step('draft.updated', () =>
    ok(B.api('PUT', W(`/channels/${P}/draft`), { contentJson: doc('비밀 임시') }), 'draft'),
  );
  // 비공개 채널 생성은 channel.created(워크스페이스 전체)를 내면 안 된다
  {
    const lo = await lastSeq();
    privateChannel2 = (
      await ok(
        A.api('POST', W('/channels'), {
          name: `adm03-ev2-${Date.now().toString(36)}`,
          type: 'private',
          memberIds: [B.userId],
        }),
        'P2',
      )
    ).id;
    privateCreateRange = [lo, await lastSeq()];
  }
  await step('channel.archived', () =>
    ok(A.api('POST', W(`/channels/${privateChannel2}/archive`)), 'archive'),
  );
  await step('channel.unarchived', () =>
    ok(A.api('POST', W(`/channels/${privateChannel2}/unarchive`)), 'unarchive'),
  );
  await step('channel.created', () =>
    ok(
      A.api('POST', W('/channels'), {
        name: `adm03-pub-${Date.now().toString(36)}`,
        type: 'public',
      }),
      'pub',
    ),
  );
  await step('user.updated', () => ok(B.api('PATCH', '/me', { title: `QA ${Date.now()}` }), 'me'));
  await step('me.updated', () => ok(B.api('PATCH', '/me', { locale: 'en' }), 'locale'));
  await step('workspace.updated', () =>
    ok(A.api('PATCH', W(''), { name: '세아위브 개발팀 ADM03' }), 'ws name'),
  );
  await step('member.role_changed', () =>
    ok(A.api('PATCH', W(`/members/${uid.erin}`), { role: 'admin' }), 'role'),
  );
  await step('member.deactivated', () =>
    ok(A.api('PATCH', W(`/members/${uid.frank}`), { status: 'deactivated' }), 'deact'),
  );
  await step('member.reactivated', () =>
    ok(A.api('PATCH', W(`/members/${uid.frank}`), { status: 'active' }), 'react'),
  );
  await step('member.left', async () => {
    const g = await login(h, 'grace');
    await ok(g.api('POST', W('/leave')), 'leave');
  });
  await step('member.joined', async () => {
    const link = await ok(
      A.api('POST', W('/invite-links'), { expiresIn: '1d', maxUses: 1 }),
      'link',
    );
    const n = await login(h, 'noah');
    await ok(n.api('POST', `/invites/${link.token}/accept`), 'accept');
  });
  // 원래대로 (다른 테스트에 영향 없게): P2 채널 대상의 채널 이벤트에서 bob을 쓰므로 P 대상 audienceId는 아래에서 채널별로 본다
  await ok(A.api('PATCH', W(`/members/${uid.erin}`), { role: 'member' }), 'role back');

  // 센티널: 워크스페이스 전체 이벤트. A·B·S가 이걸 받았으면 그 앞의 이벤트는 모두 판정이 끝났다(seq 순서 전달)
  await clearLimits();
  await ok(A.api('PATCH', W(''), { name: '세아위브 개발팀' }), 'sentinel');
  const sentinel = await lastSeq();
  for (const v of ['A', 'B', 'S'] as const)
    await live[v]!.waitFor((f) => f.t === 'event' && f.wid === wid && f.seq >= sentinel, 10_000);
  for (const v of ['A', 'B', 'S', 'O'] as const) {
    liveFrames[v] = live[v]!.events().filter((f) => f.wid === wid);
    live[v]!.close();
  }
  // 재연결 재전송: 같은 커서로 다시 붙으면 ready 전에 재전송이 끝난다 (결정적)
  for (const [v, s] of [
    ['A', A],
    ['B', B],
    ['S', S],
    ['O', O],
  ] as const) {
    await clearLimits();
    const c = await connectWs(h, s, cursors);
    replayed[v] = c.events().filter((f) => f.wid === wid);
    c.close();
  }
  eventRows = (
    await h.conn.pool.query(
      'SELECT seq::int AS seq, type, audience_kind, audience_id FROM events WHERE workspace_id = $1 AND seq > $2 ORDER BY seq',
      [wid, checkpoint],
    )
  ).rows;
}, 300_000);
afterAll(async () => h?.close());

describe('ADM-03 WebSocket 이벤트 카탈로그 전체의 대상 필터', () => {
  it('ADM-03 EVENT_PAYLOADS의 모든 이벤트 종류가 대상 표(CASES)에 있다 — 새 이벤트를 넣고 분류하지 않으면 실패한다', () => {
    expect(Object.keys(CASES).sort()).toEqual([...EVENT_TYPES].sort());
  });

  for (const type of EVENT_TYPES) {
    const c = CASES[type];
    it(`ADM-03 ${type}: audience=${c?.audience}, 받음 ${c?.receive.join('·')} / 못 받음 ${c?.deny.join('·')} (기존: ${c?.ref})`, () => {
      const [lo, hi] = ranges.get(type) ?? [0, 0];
      const rows = eventRows.filter((r) => r.seq > lo && r.seq <= hi && r.type === type);
      expect(rows.length, `${type} 이벤트가 만들어지지 않았다`).toBeGreaterThan(0);
      const failures: string[] = [];
      for (const r of rows) {
        if (r.audience_kind !== c.audience)
          failures.push(`seq ${r.seq}: audience ${r.audience_kind} (기대 ${c.audience})`);
        // 채널 이벤트는 P 또는 P2(둘 다 bob·alice만 멤버인 비공개 채널), 본인 이벤트는 bob
        if (c.audience === 'channel' && ![P, privateChannel2].includes(r.audience_id!))
          failures.push(`seq ${r.seq}: audience_id ${r.audience_id}`);
        if (c.audience === 'user' && r.audience_id !== c.audienceId!())
          failures.push(`seq ${r.seq}: audience_id ${r.audience_id} (기대 bob)`);
        for (const [path, frames] of [
          ['실시간', liveFrames],
          ['재전송', replayed],
        ] as const) {
          for (const v of c.receive)
            if (!frames[v]!.some((f) => f.seq === r.seq))
              failures.push(`${path} ${v}: seq ${r.seq}를 받지 못함`);
          for (const v of c.deny)
            if (frames[v]!.some((f) => f.seq === r.seq))
              failures.push(`${path} ${v}: seq ${r.seq}를 받으면 안 됨`);
        }
      }
      expect(failures).toEqual([]);
    });
  }

  it('ADM-03 비공개 채널을 만들면 channel.created(워크스페이스 전체)를 내지 않고, 비멤버는 그 채널의 어떤 이벤트도 받지 않는다', () => {
    const [lo, hi] = privateCreateRange;
    const rows = eventRows.filter((r) => r.seq > lo && r.seq <= hi);
    expect(rows.map((r) => r.type)).not.toContain('channel.created');
    expect(rows.filter((r) => r.audience_kind === 'workspace')).toEqual([]);
    for (const v of ['S', 'O'] as const)
      for (const frames of [liveFrames[v]!, replayed[v]!])
        expect(JSON.stringify(frames)).not.toContain(privateChannel2);
  });

  it('ADM-03 워크스페이스 비멤버(mia)는 그 워크스페이스 구독 자체가 없다 (ready 커서에 없고 이벤트 0건)', () => {
    expect(liveFrames.O).toEqual([]);
    expect(replayed.O).toEqual([]);
    expect(Object.keys(live.O!.frames.find((f) => f.t === 'ready').cursors)).not.toContain(wid);
  });
});
