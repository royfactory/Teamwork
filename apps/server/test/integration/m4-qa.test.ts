import { formatSyncCursors, type SyncResponse } from '@weave/shared';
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

// M4 QA: RT-03 GET /sync 권한 경로 보강 (비활성화된 멤버, 비공개 채널 비멤버, 다시 들어온 멤버)

let h: Harness;
let alice: Session;
let erin: Session;
let wid: string;

beforeAll(async () => {
  h = await startHarness();
  [alice, erin] = await Promise.all([login(h, 'alice'), login(h, 'erin')]);
  wid = ((await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>).find(
    (w) => w.slug === 'sae-a',
  )!.id;
});
afterAll(async () => h?.close());
beforeEach(async () => {
  if (h) await resetWriteLimits(h);
});

const W = (p: string) => `/workspaces/${wid}${p}`;
const send = async (s: Session, cid: string, text: string) => {
  await h.conn.redis.del(`rl:msg:${s.userId}`);
  const r = await s.api('POST', W(`/channels/${cid}/messages`), {
    clientMsgId: uuidv7(),
    contentJson: doc(text),
  });
  if (r.status !== 201) throw new Error(`send ${r.status}`);
};
const sync = (s: Session, cursors: Record<string, number>) =>
  s.api<SyncResponse>('GET', `/sync?cursors=${formatSyncCursors(cursors)}`);
const texts = (body: SyncResponse) =>
  body.workspaces
    .filter((w) => w.wid === wid)
    .flatMap((w) => w.events as unknown as Array<{ type: string; data: any }>)
    .filter((e) => e.type === 'message.created')
    .map((e) => e.data.message.contentText as string);

describe('RT-03 ADM-03 GET /sync 권한', () => {
  it('RT-03 ADM-03 비활성화된 워크스페이스 멤버는 /sync로 그 워크스페이스 이벤트를 받지 못한다(워크스페이스가 응답에 없다)', async () => {
    const cid = (
      await alice.api('POST', W('/channels'), {
        name: 'm4-sync-deact',
        type: 'public',
        memberIds: [erin.userId],
      })
    ).body.id as string;
    const cursor = (await erin.api('GET', W('/bootstrap'))).body.eventSeq as number;
    await h.conn.pool.query(
      `UPDATE workspace_members SET status = 'deactivated' WHERE workspace_id = $1 AND user_id = $2`,
      [wid, erin.userId],
    );
    try {
      await send(alice, cid, '비활성화 뒤 메시지');
      const r = await sync(erin, { [wid]: cursor });
      // 세션이 살아 있어도(관리 API가 세션을 폐기하지 않은 경우) 필터로 막혀야 한다. 401이어도 받지 못한 것
      if (r.status === 200) {
        expect(r.body.workspaces.some((w) => w.wid === wid)).toBe(false);
        expect(texts(r.body)).toEqual([]);
      } else expect([401, 404]).toContain(r.status);
    } finally {
      await h.conn.pool.query(
        `UPDATE workspace_members SET status = 'active' WHERE workspace_id = $1 AND user_id = $2`,
        [wid, erin.userId],
      );
    }
  });

  it('RT-03 비공개 채널에서 나간 뒤 다시 초대받기 전의 메시지는 /sync로 오지 않고, 다시 들어온 뒤의 메시지는 온다', async () => {
    const cid = (
      await alice.api('POST', W('/channels'), {
        name: 'm4-sync-rejoin',
        type: 'private',
        memberIds: [erin.userId],
      })
    ).body.id as string;
    expect((await erin.api('DELETE', W(`/channels/${cid}/members/${erin.userId}`))).status).toBe(
      204,
    );
    const cursor = (await erin.api('GET', W('/bootstrap'))).body.eventSeq as number;
    await send(alice, cid, '나가 있는 동안');
    expect(texts((await sync(erin, { [wid]: cursor })).body).includes('나가 있는 동안')).toBe(
      false,
    );
    // 아직 /sync를 다시 부르기 전에 다시 초대받는다 (03 Q8: 현재 멤버십으로 거르므로 이 경우는 보일 수 있다)
    const add = await alice.api('POST', W(`/channels/${cid}/members`), { userIds: [erin.userId] });
    expect(add.status).toBeLessThan(300);
    await send(alice, cid, '다시 들어온 뒤');
    const got = texts((await sync(erin, { [wid]: cursor })).body);
    expect(got).toContain('다시 들어온 뒤');
    // Q8 기록용: 나가 있던 동안의 메시지가 보이는지 (결정 전이라 값만 남긴다)
    console.log(
      `[Q8] 재참여 후 /sync에 나가 있던 동안 메시지 포함: ${got.includes('나가 있는 동안')}`,
    );
  });
});
