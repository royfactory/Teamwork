import { JOB_KINDS, jobs, type JobKind } from '@weave/db';
import { eq } from 'drizzle-orm';
import { pushSubscriptions } from '@weave/db';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../../src/common/infra/logger.js';
import { JobRunner, jobSentKey, type AnyJobHandler } from '../../src/jobs/runner.js';
import { sendPushJob } from '../../src/jobs/push.js';
import type { Database } from '@weave/db';
import type { PushProvider } from '@weave/providers';
import { Publisher } from '../../src/realtime/publisher/publisher.js';
import { login, sleep, startHarness, type Harness } from './harness.js';

/*
 * NOTI-04 / OPS 외부 작업(notify.push) 최소 한 번 (04 §8.7): 임대(lease) → 발송 → 성공하면 완료 표시 + 행 삭제.
 * 발송 도중 Worker가 죽으면 임대가 끝난 뒤 다른 Worker가 다시 보낸다. 완료 표시가 있으면 다시 보내지 않는다
 */
let h: Harness;
let wid: string;

beforeAll(async () => {
  h = await startHarness();
  await h.jobs.stop(); // 하네스 처리기가 끼어들지 않게
  wid = (
    await h.conn.pool.query<{ id: string }>("SELECT id FROM workspaces WHERE slug = 'weave-dev'")
  ).rows[0]!.id;
}, 300_000);
afterAll(async () => h?.close());
beforeEach(async () => {
  await h.conn.pool.query("DELETE FROM jobs WHERE kind = 'notify.push'");
});

function runnerWith(run: AnyJobHandler, leaseSec = 1) {
  const handlers = Object.fromEntries(JOB_KINDS.map((k) => [k, run])) as Record<
    JobKind,
    AnyJobHandler
  >;
  return new JobRunner({
    db: h.conn.db,
    publisher: new Publisher(h.conn.db, h.conn),
    blocking: h.conn.redis.duplicate(),
    redis: h.conn.redis,
    handlers,
    logger: createLogger('worker', 'silent'),
    leaseSec,
    lanes: [{ name: 'push', kinds: ['notify.push'], concurrency: 1 }],
  });
}
const addJob = async () => {
  const id = uuidv7();
  await h.conn.db.insert(jobs).values({ id, workspaceId: wid, kind: 'notify.push', payload: {} });
  return id;
};
const row = async (id: string) => (await h.conn.db.select().from(jobs).where(eq(jobs.id, id)))[0];

describe('NOTI-04 OPS 외부 작업 임대', () => {
  it('NOTI-04 OPS 성공하면 완료 표시를 남기고 행을 지운다. 처리 중에는 행이 남아 있고 다른 Worker에게 보이지 않는다', async () => {
    let release!: () => void;
    const sent: string[] = [];
    const runner = runnerWith({
      external: true,
      run: async (job) => {
        await new Promise<void>((r) => (release = r));
        sent.push(job.id);
      },
    });
    const id = await addJob();
    const p = runner.runOnce(['notify.push']);
    for (let i = 0; i < 50 && !release; i++) await sleep(20);
    // 처리 중: 행은 남아 있고(삭제 커밋 전), 임대 중이라 run_at이 미래 → 다른 Worker가 가져가지 않는다
    const leased = await row(id);
    expect(leased).toBeDefined();
    expect(leased!.attempts).toBe(1);
    expect(leased!.runAt.getTime()).toBeGreaterThan(Date.now());
    const other = runnerWith({ external: true, run: async () => void sent.push('dup') });
    expect(await other.runOnce(['notify.push'])).toBe(false);
    release();
    await p;
    expect(sent).toEqual([id]);
    expect(await row(id)).toBeUndefined();
    expect(await h.conn.redis.exists(jobSentKey(id))).toBe(1);
    void runner.stop();
    void other.stop();
  });

  it('NOTI-04 OPS 발송 도중 Worker가 죽으면(응답 없음) 임대가 끝난 뒤 다른 Worker가 다시 보낸다 — 최소 한 번', async () => {
    const id = await addJob();
    let started = 0;
    const dead = runnerWith({
      external: true,
      run: () => {
        started++;
        return new Promise(() => {}); // 프로세스가 죽은 것처럼 끝나지 않는다
      },
    });
    void dead.runOnce(['notify.push']);
    for (let i = 0; i < 50 && started === 0; i++) await sleep(20);
    expect(started).toBe(1);
    const sent: string[] = [];
    const next = runnerWith({ external: true, run: async (job) => void sent.push(job.id) });
    expect(await next.runOnce(['notify.push'])).toBe(false); // 아직 임대 중
    await sleep(1_200); // 임대(1초) 만료
    expect(await next.runOnce(['notify.push'])).toBe(true);
    expect(sent).toEqual([id]);
    expect(await row(id)).toBeUndefined();
    void dead.stop();
    void next.stop();
  });

  it('NOTI-04 OPS 보낸 뒤 행 삭제 전에 죽었으면(완료 표시 있음) 다시 보내지 않고 행만 지운다', async () => {
    const id = await addJob();
    await h.conn.redis.set(jobSentKey(id), '1', 'EX', 60);
    const sent: string[] = [];
    const runner = runnerWith({ external: true, run: async (job) => void sent.push(job.id) });
    expect(await runner.runOnce(['notify.push'])).toBe(true);
    expect(sent).toEqual([]);
    expect(await row(id)).toBeUndefined();
    void runner.stop();
  });

  it('NOTI-04 OPS 처리기 예외는 재시도 일정으로, 임대로 5번 되돌아온 작업은 dead', async () => {
    const id = await addJob();
    const failing = runnerWith({
      external: true,
      run: async () => {
        throw new Error('boom');
      },
    });
    expect(await failing.runOnce(['notify.push'])).toBe(true);
    const r = await row(id);
    expect(r).toMatchObject({ attempts: 1, deadAt: null });
    expect(r!.runAt.getTime()).toBeGreaterThan(Date.now());
    // 임대가 계속 끝난(처리 중 죽음) 작업: attempts가 한도에 이르면 돌리지 않는다
    await h.conn.pool.query('UPDATE jobs SET attempts = 5, run_at = now() WHERE id = $1', [id]);
    let ran = 0;
    const r2 = runnerWith({ external: true, run: async () => void ran++ });
    expect(await r2.runOnce(['notify.push'])).toBe(true);
    expect(ran).toBe(0);
    expect((await row(id))!.deadAt).not.toBeNull();
    void failing.stop();
    void r2.stop();
  });
});

describe('OPS L5 중복 발송·임대 잃음', () => {
  it('OPS push.send가 ok를 돌려준 직후 완료 표시: 그 뒤 구독 정리가 실패해 재시도돼도 다시 보내지 않는다', async () => {
    await login(h, 'alice'); // 세션 하나
    const r = (
      await h.conn.pool.query<{ uid: string; sid: string; cid: string }>(
        `SELECT u.id AS uid, s.id AS sid, c.id AS cid FROM users u
           JOIN sessions s ON s.user_id = u.id
           JOIN channels c ON c.workspace_id = $1 AND c.name = 'general'
          WHERE u.email = 'alice@sae-a.test' LIMIT 1`,
        [wid],
      )
    ).rows[0]!;
    const subId = uuidv7();
    await h.conn.db.insert(pushSubscriptions).values({
      id: subId,
      userId: r.uid,
      sessionId: r.sid,
      endpoint: `https://push.example/${subId}`,
      p256dh: 'p',
      auth: 'a',
    });
    let sends = 0;
    const push = {
      publicKey: 'k',
      send: async () => (sends++, 'ok' as const),
    } as unknown as PushProvider;
    // 발송 뒤 구독 정리(UPDATE push_subscriptions)가 DB 오류로 실패한다
    const flakyDb = new Proxy(h.conn.db, {
      get(t, p, rcv) {
        if (p === 'update')
          return () => {
            throw new Error('db blip after send');
          };
        return Reflect.get(t, p, rcv);
      },
    }) as Database;
    const runner = runnerWith(sendPushJob(flakyDb, push, h.conn.redis));
    const id = uuidv7();
    await h.conn.db.insert(jobs).values({
      id,
      workspaceId: wid,
      kind: 'notify.push',
      payload: { subscriptionId: subId, userId: r.uid, payload: { channelId: r.cid } },
    });
    expect(await runner.runOnce(['notify.push'])).toBe(true);
    expect(sends).toBe(1);
    expect(await h.conn.redis.exists(jobSentKey(id))).toBe(1);
    expect((await row(id))!.attempts).toBe(1); // 실패로 재시도 일정
    await h.conn.pool.query('UPDATE jobs SET run_at = now() WHERE id = $1', [id]);
    expect(await runner.runOnce(['notify.push'])).toBe(true);
    expect(sends).toBe(1); // 다시 보내지 않는다
    expect(await row(id)).toBeUndefined();
    await h.conn.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, subId));
    void runner.stop();
  });

  it('OPS 임대 시간을 넘긴 뒤의 실패는 다른 Worker가 다시 잡은 임대를 덮어쓰지 않는다', async () => {
    const id = await addJob();
    const runner = runnerWith({
      external: true,
      run: async (job) => {
        // 그 사이 임대가 끝나 다른 Worker가 다시 가져갔다(attempts +1, 1시간 임대)
        await h.conn.pool.query(
          "UPDATE jobs SET attempts = attempts + 1, run_at = now() + interval '1 hour' WHERE id = $1",
          [job.id],
        );
        throw new Error('late failure');
      },
    });
    expect(await runner.runOnce(['notify.push'])).toBe(true);
    const r = await row(id);
    expect(r!.attempts).toBe(2);
    expect(r!.lastError).toBeNull();
    expect(r!.runAt.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
    void runner.stop();
  });
});
