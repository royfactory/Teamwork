// QA: M2 PRES-01 시간에 따라 바뀌는 상태 (10분 무활동 → 자리비움, 30초 유예 뒤 오프라인)
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { presenceConnKey, PRESENCE_CHANNEL } from '../../src/realtime/presence/presence.js';
import {
  connectWs,
  login,
  resetWriteLimits,
  sleep,
  startHarness,
  type Harness,
  type Session,
} from '../integration/harness.js';

let h: Harness;
let alice: Session;
let wid: string;

beforeAll(async () => {
  h = await startHarness();
  alice = await login(h, 'alice');
  const ws = (await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>;
  wid = ws.find((w) => w.slug === 'sae-a')!.id;
});
afterAll(async () => h?.close());
beforeEach(async () => {
  if (!h) return;
  await resetWriteLimits(h);
  await h.conn.redis.del('rl:login-ip:127.0.0.1');
});

const cursorOf = async (s: Session) => ({
  [wid]: (await s.api('GET', `/workspaces/${wid}/bootstrap`)).body.eventSeq as number,
});
const presenceOf = (uid: string, p?: string) => (f: any) =>
  f.t === 'ephemeral' &&
  f.type === 'presence' &&
  f.data.userId === uid &&
  (!p || f.data.presence === p);

describe('PRES-01 시간에 따른 상태 변화', () => {
  it('PRES-01 연결은 있지만 10분 동안 입력·포커스가 없으면 자리비움(away)이 되고, 다시 입력하면 온라인이 된다', async () => {
    const target = await login(h, 'iris');
    const t = await connectWs(h, target, await cursorOf(target));
    t.ws.send(JSON.stringify({ t: 'focus', state: 'active', wid, channelId: null }));
    const w = await connectWs(h, alice, await cursorOf(alice));
    w.ws.send(JSON.stringify({ t: 'presence.watch', userIds: [target.userId] }));
    expect((await w.waitFor(presenceOf(target.userId))).data.presence).toBe('online');
    // 마지막 활동을 10분 1초 전으로 돌리고 다시 계산하게 한다 (heartbeat가 하는 일과 같다)
    const key = presenceConnKey(target.userId);
    const hash = await h.conn.redis.hgetall(key);
    expect(Object.keys(hash).length).toBeGreaterThan(0);
    for (const [field, raw] of Object.entries(hash)) {
      const v = JSON.parse(raw);
      v.lastActiveAt = Date.now() - (10 * 60_000 + 1_000);
      await h.conn.redis.hset(key, field, JSON.stringify(v));
    }
    await h.conn.redis.publish(PRESENCE_CHANNEL, target.userId);
    await w.waitFor(presenceOf(target.userId, 'away'));
    // 다시 입력(focus active)하면 온라인으로 돌아온다
    t.ws.send(JSON.stringify({ t: 'focus', state: 'active', wid, channelId: null }));
    await w.waitFor((f) => presenceOf(target.userId, 'online')(f) && w.frames.indexOf(f) > 1);
    t.close();
    w.close();
  });

  it('PRES-01 연결이 끊긴 뒤 30초 안에 다시 붙으면 offline으로 바꾸지 않고, 돌아오지 않으면 30초 뒤 offline이 된다', async () => {
    const back = await login(h, 'jack');
    const gone = await login(h, 'kate');
    const [b1, g1] = await Promise.all([
      connectWs(h, back, await cursorOf(back)),
      connectWs(h, gone, await cursorOf(gone)),
    ]);
    const w = await connectWs(h, alice, await cursorOf(alice));
    w.ws.send(JSON.stringify({ t: 'presence.watch', userIds: [back.userId, gone.userId] }));
    await w.waitFor(presenceOf(back.userId, 'online'));
    await w.waitFor(presenceOf(gone.userId, 'online'));
    const closedAt = Date.now();
    b1.close();
    g1.close();
    await sleep(2_000);
    const b2 = await connectWs(h, back, await cursorOf(back)); // 2초 만에 다시 연결
    const off = await w.waitFor(presenceOf(gone.userId, 'offline'), 40_000);
    const after = Date.now() - closedAt;
    expect(off.data.presence).toBe('offline');
    expect(after).toBeGreaterThanOrEqual(30_000); // 유예 30초가 지난 뒤에만
    expect(after).toBeLessThan(40_000);
    await sleep(1_500);
    expect(w.frames.some(presenceOf(back.userId, 'offline'))).toBe(false); // 다시 붙은 사람은 계속 온라인
    b2.close();
    w.close();
  }, 60_000);
});
