import { formatSyncCursors, type SyncResponse } from '@weave/shared';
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
} from '../integration/harness.js';

/*
 * RT-03 / OPS (09 §6.1·§7.3): 클라이언트 커서가 서버의 현재 last_seq보다 크면(DB 복구·손실 있는 장애 조치로 seq가 되감김)
 * WS·/sync 모두 resync를 요구한다. 같거나 작은 정상 커서, 빠르게 발행되는 실시간 이벤트를 받은 직후의 커서는 오탐하지 않는다.
 */
let h: Harness;
let alice: Session;
let bob: Session;
let wid: string;
let cid: string;

const lastSeq = async () =>
  Number(
    (
      await h.conn.pool.query<{ last_seq: string }>(
        'SELECT last_seq FROM workspace_event_counters WHERE workspace_id = $1',
        [wid],
      )
    ).rows[0]!.last_seq,
  );
const sync = (s: Session, cursors: Record<string, number>) =>
  s.api<SyncResponse>('GET', `/sync?cursors=${formatSyncCursors(cursors)}`);
const send = async (s: Session, text: string) => {
  const r = await s.api('POST', `/workspaces/${wid}/channels/${cid}/messages`, {
    clientMsgId: uuidv7(),
    contentJson: doc(text),
  });
  if (r.status !== 201) throw new Error(`send ${r.status}`);
};

beforeAll(async () => {
  h = await startHarness();
  [alice, bob] = await Promise.all([login(h, 'alice'), login(h, 'bob')]);
  wid = ((await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>).find(
    (w) => w.slug === 'weave-dev',
  )!.id;
  cid = (
    await h.conn.pool.query<{ id: string }>(
      "SELECT id FROM channels WHERE workspace_id = $1 AND name = 'general'",
      [wid],
    )
  ).rows[0]!.id;
}, 300_000);
afterAll(async () => h?.close());
beforeEach(async () => {
  await resetWriteLimits(h);
  await h.conn.redis.del(`rl:msg:${alice.userId}`, `rl:msg:${bob.userId}`);
});

describe('RT-03 OPS 커서가 서버보다 앞서면 resync', () => {
  it('RT-03 OPS WS: 커서 > last_seq이면 resync_required, ready 커서는 서버 위치', async () => {
    const seq = await lastSeq();
    const c = await connectWs(h, alice, { [wid]: seq + 50 });
    await c.waitFor((f) => f.t === 'resync_required' && f.wid === wid);
    const ready = c.frames.find((f) => f.t === 'ready');
    expect(ready.cursors[wid]).toBe(seq);
    c.close();
  });

  it('RT-03 OPS /sync: 커서 > last_seq이면 resyncRequired, cursor는 서버 위치', async () => {
    const seq = await lastSeq();
    const r = await sync(alice, { [wid]: seq + 1 });
    expect(r.status).toBe(200);
    expect(r.body.workspaces.find((w) => w.wid === wid)).toMatchObject({
      resyncRequired: true,
      cursor: seq,
      events: [],
    });
  });

  it('RT-03 OPS 커서 = last_seq(정상)는 resync가 아니다 — WS·/sync', async () => {
    const seq = await lastSeq();
    const c = await connectWs(h, alice, { [wid]: seq });
    await new Promise((r) => setTimeout(r, 300));
    expect(c.frames.filter((f) => f.t === 'resync_required')).toEqual([]);
    expect(c.frames.find((f) => f.t === 'ready').cursors[wid]).toBe(seq);
    c.close();
    const r = await sync(alice, { [wid]: seq });
    expect(r.body.workspaces.find((w) => w.wid === wid)).toMatchObject({
      resyncRequired: false,
      cursor: seq,
    });
  });

  it('RT-03 OPS 빠르게 발행되는 중에 방금 받은 실시간 seq로 다시 구독·/sync해도 오탐이 없다', async () => {
    const live = await connectWs(h, alice, { [wid]: await lastSeq() });
    const maxSeen = () =>
      Math.max(
        0,
        ...live
          .events()
          .filter((e) => e.wid === wid)
          .map((e) => e.seq as number),
      );
    // bob이 메시지를 쏟아낸다 (동시에 여러 개, 커밋 순서 = seq 순서)
    let sending = true;
    const writer = (async () => {
      for (let i = 0; i < 6; i++) {
        await h.conn.redis.del(`rl:msg:${bob.userId}`);
        await Promise.all(Array.from({ length: 5 }, (_, j) => send(bob, `burst ${i}-${j}`)));
        await h.conn.redis.del(`rl:msg:${bob.userId}`);
      }
      sending = false;
    })();
    const falsePositives: string[] = [];
    let checks = 0;
    while (sending || checks < 3) {
      const cursor = maxSeen();
      if (cursor > 0) {
        await resetWriteLimits(h); // 티켓(분당 30)·/sync 한도
        // 방금 받은 seq를 커서로: 새 WS 구독
        const c = await connectWs(h, alice, { [wid]: cursor });
        await new Promise((r) => setTimeout(r, 30));
        if (c.frames.some((f) => f.t === 'resync_required'))
          falsePositives.push(`ws cursor=${cursor}`);
        c.close();
        // 같은 커서로 /sync
        const r = await sync(alice, { [wid]: cursor });
        if (r.body.workspaces.find((w) => w.wid === wid)?.resyncRequired)
          falsePositives.push(`sync cursor=${cursor}`);
        checks++;
      }
      await new Promise((r) => setTimeout(r, 10));
      if (!sending && checks >= 3) break;
    }
    await writer;
    expect(checks).toBeGreaterThanOrEqual(3);
    expect(falsePositives).toEqual([]);
    // 실시간으로 받은 마지막 seq는 서버 last_seq를 넘지 않는다 (오탐 판정의 전제)
    expect(maxSeen()).toBeLessThanOrEqual(await lastSeq());
    live.close();
  });
});
