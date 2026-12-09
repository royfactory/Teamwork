import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  connectWs,
  login,
  startHarness,
  waitForJobs,
  type Harness,
  type Session,
} from './harness.js';

// NOTI-05 "DND 중에는 모든 푸시와 소리를 끄고, 뱃지와 Activity는 그대로 쌓는다"
// m3.test.ts는 "연결 없음 → Web Push 안 감 + 뱃지(mentionCount)"를 확인했다. 여기서는
//  - 연결 중(OS 알림 권한 있음)일 때 ephemeral notification(= OS 알림 + 소리, sound 필드)이 오지 않는다
//  - Activity 목록·안 읽음 수·activity.created가 그대로 쌓인다
//  - 수동 DND와 요일 스케줄 DND 둘 다
// 소리의 유일한 경로는 notification 프레임/Web Push의 sound → 웹 Notification `silent`다(apps/web lib/notify.ts, sw.js)

let h: Harness;
let alice: Session;
let olivia: Session;
let wid: string;
let cid: string;

beforeAll(async () => {
  h = await startHarness();
  [alice, olivia] = await Promise.all([login(h, 'alice'), login(h, 'olivia')]);
  wid = ((await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>).find(
    (w) => w.slug === 'sae-a',
  )!.id;
  cid = (
    await alice.api('POST', `/workspaces/${wid}/channels`, {
      name: `noti05-${Date.now().toString(36)}`,
      type: 'public',
      memberIds: [olivia.userId],
    })
  ).body.id;
});
afterAll(async () => h?.close());
beforeEach(async () => {
  if (!h) return;
  const keys = await h.conn.redis.keys('rl:*');
  if (keys.length) await h.conn.redis.del(...keys);
  await olivia.api('DELETE', '/me/dnd');
  await olivia.api('PUT', '/me/dnd/schedule', { schedule: null });
});

const W = (p: string) => `/workspaces/${wid}${p}`;
const mention = (text: string) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'mention', attrs: { kind: 'user', userId: olivia.userId } },
        { type: 'text', text: ` ${text}` },
      ],
    },
  ],
});
const post = async (content: unknown) => {
  await h.conn.redis.del(`rl:msg:${alice.userId}`);
  const r = await alice.api('POST', W(`/channels/${cid}/messages`), {
    clientMsgId: uuidv7(),
    contentJson: content,
  });
  expect(r.status).toBe(201);
  return r.body as { id: string };
};

/** OS 알림 권한이 있는 웹 연결 (다른 대화방을 보고 있음) */
async function connectOlivia() {
  const cursor = { [wid]: (await olivia.api('GET', W('/bootstrap'))).body.eventSeq as number };
  const ws = await connectWs(h, olivia, cursor);
  ws.ws.send(
    JSON.stringify({
      t: 'focus',
      state: 'active',
      wid,
      channelId: null,
      clientType: 'web',
      notifyPermission: 'granted',
    }),
  );
  // focus 프레임 처리 확인: 프레즌스 항목에 권한이 기록될 때까지
  const deadline = Date.now() + 3_000;
  for (;;) {
    const keys = await h.conn.redis.keys(`presence:conn:${olivia.userId}*`);
    const vals = keys.length ? await Promise.all(keys.map((k) => h.conn.redis.hgetall(k))) : [];
    if (JSON.stringify(vals).includes('granted')) break;
    if (Date.now() > deadline) break; // 저장 형식이 달라도 아래 대조군이 판정한다
    await new Promise((r) => setTimeout(r, 30));
  }
  return ws;
}

const activity = async () =>
  (await olivia.api('GET', W('/activity?filter=all'))).body as {
    items: Array<{ messageId?: string; message?: { id: string } }>;
    unreadCount: number;
  };
const hasActivity = (a: Awaited<ReturnType<typeof activity>>, mid: string) =>
  JSON.stringify(a.items).includes(mid);
const mentionCount = async () =>
  (await olivia.api('GET', W('/bootstrap'))).body.channels.find((c: { id: string }) => c.id === cid)
    .mentionCount as number;

async function dndCase(turnOn: () => Promise<void>) {
  const ws = await connectOlivia();
  h.push.sent.length = 0;
  const beforeAct = await activity();
  const beforeMentions = await mentionCount();
  await turnOn();
  const quiet = await post(mention('방해금지 중 멘션'));
  await waitForJobs(h);
  // Activity는 쌓인다: 목록·안 읽음 수·실시간 activity.created
  const act = await activity();
  expect(hasActivity(act, quiet.id)).toBe(true);
  expect(act.unreadCount).toBe(beforeAct.unreadCount + 1);
  await ws.waitFor(
    (f) =>
      f.t === 'event' && f.type === 'activity.created' && JSON.stringify(f.data).includes(quiet.id),
    5_000,
  );
  // 뱃지도 쌓인다
  expect(await mentionCount()).toBe(beforeMentions + 1);
  // DND 해제 → 대조군 멘션은 notification(sound: true)으로 온다
  await olivia.api('DELETE', '/me/dnd');
  await olivia.api('PUT', '/me/dnd/schedule', { schedule: null });
  const loud = await post(mention('해제 후 멘션'));
  await waitForJobs(h);
  const n = await ws.waitFor(
    (f) => f.t === 'ephemeral' && f.type === 'notification' && f.data.messageId === loud.id,
    5_000,
  );
  expect(n.data.sound).toBe(true);
  // 같은 연결·같은 Pub/Sub 채널로 순서대로 오므로, 대조군이 도착했다면 DND 중 멘션의 알림은 오지 않은 것이다
  const notes = ws.frames.filter((f) => f.t === 'ephemeral' && f.type === 'notification');
  expect(notes.map((f) => f.data.messageId)).toEqual([loud.id]);
  expect(h.push.sent.filter((p) => JSON.stringify(p).includes(quiet.id))).toEqual([]);
  ws.close();
}

describe('NOTI-05 방해금지 중 소리·OS 알림 끔, Activity는 쌓음', () => {
  it('NOTI-05 수동 방해금지 중에는 연결된 기기에도 notification(OS 알림·소리)을 보내지 않고, Activity 목록·안 읽음 수·activity.created와 멘션 뱃지는 쌓인다', async () => {
    await dndCase(async () => {
      const r = await olivia.api('PUT', '/me/dnd', {
        until: new Date(Date.now() + 3600_000).toISOString(),
      });
      expect(r.status).toBe(200);
    });
  });

  it('NOTI-05 요일 스케줄로 방해금지인 시간에도 같다 (내 시간대 기준)', async () => {
    await dndCase(async () => {
      await olivia.api('PATCH', '/me', { timezone: 'UTC' });
      const now = new Date();
      const day = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][now.getUTCDay()]!;
      const hh = String(now.getUTCHours()).padStart(2, '0');
      const next = String((now.getUTCHours() + 1) % 24).padStart(2, '0');
      // 정시 경계에 걸리지 않게 이번 시간 전체 + 다음 시간
      const r = await olivia.api('PUT', '/me/dnd/schedule', {
        schedule: { [day]: [`${hh}:00`, `${next}:59`] },
      });
      expect(r.body.activeUntil).not.toBeNull();
    });
  });

  it('NOTI-05 연결이 없으면 Web Push도 보내지 않고(소리 없음), DND가 아니면 sound=true로 보낸다', async () => {
    const sub = await olivia.api('POST', '/me/push-subscriptions', {
      endpoint: `https://push.example/${olivia.userId}/noti05`,
      keys: {
        p256dh:
          'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
        auth: 'tBHItJI5svbpez7KI4CCXg',
      },
    });
    expect(sub.status).toBeLessThan(300);
    h.push.sent.length = 0;
    await olivia.api('PUT', '/me/dnd', { until: new Date(Date.now() + 3600_000).toISOString() });
    const quiet = await post(mention('푸시 금지'));
    await waitForJobs(h);
    expect(h.push.sent.filter((p) => JSON.stringify(p).includes(quiet.id))).toEqual([]);
    expect(hasActivity(await activity(), quiet.id)).toBe(true);
    await olivia.api('DELETE', '/me/dnd');
    const loud = await post(mention('푸시 허용'));
    await waitForJobs(h);
    const sent = h.push.sent.filter((p) => JSON.stringify(p).includes(loud.id));
    expect(sent).toHaveLength(1);
    expect((sent[0] as { payload: { sound: boolean } }).payload.sound).toBe(true);
  });
});
