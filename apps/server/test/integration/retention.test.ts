import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanupFiles } from '../../src/jobs/cron.js';
import {
  cleanupExpiredAuth,
  purgeDeletedMessages,
  withCronLock,
} from '../../src/jobs/retention.js';
import { retentionPurged } from '../../src/common/metrics/metrics.js';
import {
  doc,
  login,
  resetWriteLimits,
  startHarness,
  waitForJobs,
  type Harness,
  type Session,
} from './harness.js';

// C7 (00 §3.5) 보관 기간 정리: 04 §8.7, 05 §3.9, 03 §17 Q3
let h: Harness;
let alice: Session;
let carol: Session;
let wid: string;
let cid: string;

const W = (p: string) => `/workspaces/${wid}${p}`;
const q = (text: string, values: unknown[] = []) => h.conn.pool.query(text, values);

beforeAll(async () => {
  h = await startHarness();
  [alice, carol] = await Promise.all([login(h, 'alice'), login(h, 'carol')]);
  wid = ((await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>).find(
    (w) => w.slug === 'sae-a',
  )!.id;
  const r = await alice.api('POST', W('/channels'), {
    name: 'retention',
    type: 'public',
    memberIds: [carol.userId],
  });
  cid = r.body.id;
});
afterAll(async () => h?.close());
/** 쓰기 한도와 메시지 전송 한도(rl:*)를 비운다 (한도 자체는 다른 테스트가 검증한다) */
async function resetLimits() {
  await resetWriteLimits(h);
  const keys = await h.conn.redis.keys('rl:*');
  if (keys.length) await h.conn.redis.del(...keys);
}
beforeEach(async () => {
  if (h) await resetLimits();
});

async function upload(s: Session, name: string, body: Buffer, opts: { complete?: boolean } = {}) {
  const prep = await s.api('POST', W('/files'), { name, size: body.length, mime: 'text/plain' });
  if (prep.status !== 201) throw new Error(`prepare ${prep.status}`);
  const put = await fetch(prep.body.upload.url, {
    method: 'PUT',
    headers: prep.body.upload.headers,
    body,
  });
  if (!put.ok) throw new Error(`put ${put.status}`);
  if (opts.complete === false) return prep.body.file as { id: string };
  const done = await s.api('POST', W(`/files/${prep.body.file.id}/complete`));
  if (done.status !== 200) throw new Error(`complete ${done.status}`);
  return done.body as { id: string };
}
async function postAndDelete(text: string, daysAgo: number, extra: Record<string, unknown> = {}) {
  const m = await carol.api('POST', W(`/channels/${cid}/messages`), {
    clientMsgId: uuidv7(),
    contentJson: doc(text),
    ...extra,
  });
  if (m.status !== 201) throw new Error(`post ${m.status}`);
  expect((await carol.api('DELETE', W(`/messages/${m.body.id}`))).status).toBe(204);
  await q(`UPDATE messages SET deleted_at = now() - make_interval(days => $2) WHERE id = $1`, [
    m.body.id,
    daysAgo,
  ]);
  return m.body as { id: string; seq: number };
}
const row = async (id: string) =>
  (await q('SELECT * FROM messages WHERE id = $1', [id])).rows[0] as {
    content_json: unknown;
    content_text: string;
    seq: string;
    deleted_at: Date | null;
    has_files: boolean;
  };
const bigmHits = async (needle: string) =>
  Number(
    (
      await q(
        `SELECT count(*)::int AS n FROM messages WHERE workspace_id = $1 AND content_text LIKE likequery($2)`,
        [wid, needle],
      )
    ).rows[0].n,
  );

describe('MSG-06 03 §17 Q3 지운 지 30일 지난 메시지 본문 지우기', () => {
  it('MSG-06 30일 지난 삭제 메시지는 본문·첨부(스토리지)가 지워지고 검색에도 걸리지 않는다. 행(seq)은 묘비로 남는다', async () => {
    const f = await upload(carol, 'old.txt', Buffer.from('old-attachment'));
    await waitForJobs(h, 20_000);
    const old = await postAndDelete('퍼지대상본문 오래된', 31, { fileIds: [f.id] });
    // 메시지 삭제가 이미 지움 표시한 첨부를 되돌려 "표시가 빠진" 경우도 정리되는지 본다
    await q('UPDATE files SET deleted_at = NULL, deleted_by = NULL WHERE id = $1', [f.id]);
    // 남아 있던 Web Push 작업(포기한 것)의 미리보기 본문도 지운다
    await q(
      `INSERT INTO jobs (id, workspace_id, kind, payload, dead_at) VALUES ($1, $2, 'notify.push', $3, now())`,
      [uuidv7(), wid, JSON.stringify({ payload: { messageId: old.id, body: '퍼지대상본문' } })],
    );
    expect(await bigmHits('퍼지대상본문')).toBe(1);

    const before = retentionPurged.get({ kind: 'message_body' });
    const r = await purgeDeletedMessages(h.conn.db, { search: { removeMessage: async () => {} } });
    expect(r.messages).toBeGreaterThanOrEqual(1);
    expect(r.files).toBe(1);
    expect(r.pushJobs).toBe(1);
    expect(retentionPurged.get({ kind: 'message_body' })).toBe(before + r.messages);

    const m = await row(old.id);
    expect(m).toMatchObject({ content_json: null, content_text: '', has_files: false });
    expect(Number(m.seq)).toBe(old.seq);
    expect(m.deleted_at).not.toBeNull();
    expect(await bigmHits('퍼지대상본문')).toBe(0);
    const s = await alice.api('GET', W(`/search/messages?q=${encodeURIComponent('퍼지대상본문')}`));
    expect(s.status).toBe(200);
    expect(s.body.hits).toHaveLength(0);
    const jobs = await q(`SELECT 1 FROM jobs WHERE payload->'payload'->>'messageId' = $1`, [
      old.id,
    ]);
    expect(jobs.rowCount).toBe(0);

    // 첨부: 지움 표시 → file-cleanup이 스토리지(원본)와 행을 지운다
    const { rows: fr } = await q('SELECT storage_key, deleted_at FROM files WHERE id = $1', [f.id]);
    expect(fr[0].deleted_at).not.toBeNull();
    expect(await h.storage.head(fr[0].storage_key)).not.toBeNull();
    await cleanupFiles(h.conn.db, h.storage);
    expect(await h.storage.head(fr[0].storage_key)).toBeNull();
    expect((await q('SELECT 1 FROM files WHERE id = $1', [f.id])).rowCount).toBe(0);
    // 다시 돌려도 할 일이 없다 (본문을 지운 행은 대상 인덱스에서 빠진다)
    expect((await purgeDeletedMessages(h.conn.db)).messages).toBe(0);
  });

  it('MSG-06 지운 지 30일이 안 된 메시지와 지우지 않은 메시지는 본문을 남긴다', async () => {
    const recent = await postAndDelete('최근삭제본문 보관', 29);
    const live = await carol.api('POST', W(`/channels/${cid}/messages`), {
      clientMsgId: uuidv7(),
      contentJson: doc('살아있는본문'),
    });
    await purgeDeletedMessages(h.conn.db);
    expect((await row(recent.id)).content_text).toContain('최근삭제본문');
    expect((await row(recent.id)).content_json).not.toBeNull();
    expect((await row(live.body.id)).content_text).toContain('살아있는본문');
    expect(await bigmHits('최근삭제본문')).toBe(1);
  });

  it('MSG-06 배치로 나눠 처리하고, 한 번 실행의 배치 수 상한과 종료 신호에서 멈춘다', async () => {
    const ids = [];
    for (let i = 0; i < 5; i++) {
      await resetLimits();
      ids.push((await postAndDelete(`배치본문${i}`, 40)).id);
    }
    expect((await purgeDeletedMessages(h.conn.db, { shouldStop: () => true })).batches).toBe(0);
    const first = await purgeDeletedMessages(h.conn.db, { batchSize: 2, maxBatches: 2 });
    expect(first).toMatchObject({ messages: 4, batches: 2 });
    const rest = await purgeDeletedMessages(h.conn.db, { batchSize: 2 });
    expect(rest).toMatchObject({ messages: 1, batches: 1 });
    for (const id of ids) expect((await row(id)).content_text).toBe('');
  });
});

describe('OPS 만료 초대·세션 정리', () => {
  it('OPS 만료·폐기 뒤 보관 기간이 지난 초대·링크·세션·auth_tokens만 지우고 유효한 것은 남긴다', async () => {
    const uid = alice.userId;
    const ago = (d: number) => new Date(Date.now() - d * 86_400_000);
    const later = (d: number) => new Date(Date.now() + d * 86_400_000);
    const inv = async (expires: Date, revoked: Date | null) => {
      const id = uuidv7();
      await q(
        `INSERT INTO workspace_invites (id, workspace_id, email, token_hash, invited_by, expires_at, revoked_at, accepted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now())`,
        [id, wid, `${id}@sae-a.test`, `h-${id}`, uid, expires, revoked],
      );
      return id;
    };
    const link = async (expires: Date | null, revoked: Date | null) => {
      const id = uuidv7();
      await q(
        `INSERT INTO invite_links (id, workspace_id, token, created_by, expires_at, revoked_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, wid, `t-${id}`, uid, expires, revoked],
      );
      return id;
    };
    const sess = async (expires: Date, revoked: Date | null) => {
      const id = uuidv7();
      await q(
        `INSERT INTO sessions (id, user_id, family_id, refresh_token_hash, client_type, expires_at, revoked_at)
         VALUES ($1, $2, $3, $4, 'web', $5, $6)`,
        [id, uid, uuidv7(), `r-${id}`, expires, revoked],
      );
      return id;
    };
    const tok = async (expires: Date, used: Date | null) => {
      const id = uuidv7();
      await q(
        `INSERT INTO auth_tokens (id, user_id, purpose, token_hash, expires_at, used_at)
         VALUES ($1, $2, 'reset_password', $3, $4, $5)`,
        [id, uid, `a-${id}`, expires, used],
      );
      return id;
    };
    const gone = {
      invExpired: await inv(ago(31), null),
      invRevoked: await inv(later(3), ago(31)),
      linkExpired: await link(ago(31), null),
      linkRevoked: await link(null, ago(31)),
      sessExpired: await sess(ago(8), null),
      sessRevoked: await sess(later(20), ago(8)),
      tokExpired: await tok(ago(8), null),
      tokUsed: await tok(later(1), ago(8)),
    };
    const kept = {
      invValid: await inv(later(7), null),
      invRecent: await inv(ago(29), null),
      linkForever: await link(null, null),
      linkRecent: await link(ago(1), ago(29)),
      sessValid: await sess(later(30), null),
      sessRecent: await sess(ago(6), ago(6)),
      tokValid: await tok(later(1), null),
    };
    const r = await cleanupExpiredAuth(h.conn.db, { batchSize: 1 });
    expect(r).toEqual({ invites: 2, inviteLinks: 2, sessions: 2, authTokens: 2 });
    const exists = async (id: string) =>
      (
        await q(
          `SELECT 1 FROM workspace_invites WHERE id = $1 UNION ALL SELECT 1 FROM invite_links WHERE id = $1
           UNION ALL SELECT 1 FROM sessions WHERE id = $1 UNION ALL SELECT 1 FROM auth_tokens WHERE id = $1`,
          [id],
        )
      ).rowCount;
    for (const [k, id] of Object.entries(gone)) expect([k, await exists(id)]).toEqual([k, 0]);
    for (const [k, id] of Object.entries(kept)) expect([k, await exists(id)]).toEqual([k, 1]);
    // 로그인 세션은 그대로 동작한다
    expect((await alice.api('GET', '/workspaces')).status).toBe(200);
  });

  it('OPS 올리다 만(완료하지 않은) 업로드는 지움 표시 뒤 스토리지 업로드 키와 행까지 지워진다', async () => {
    const f = await upload(carol, 'orphan.txt', Buffer.from('orphan'), { complete: false });
    const key = `ws/${wid}/uploads/${f.id}`;
    expect(await h.storage.head(key)).not.toBeNull();
    await q(`UPDATE files SET created_at = now() - interval '25 hours' WHERE id = $1`, [f.id]);
    await cleanupFiles(h.conn.db, h.storage);
    expect(
      (await q('SELECT deleted_at FROM files WHERE id = $1', [f.id])).rows[0].deleted_at,
    ).not.toBeNull();
    await q(`UPDATE files SET deleted_at = now() - interval '25 hours' WHERE id = $1`, [f.id]);
    await cleanupFiles(h.conn.db, h.storage);
    expect(await h.storage.head(key)).toBeNull();
    expect((await q('SELECT 1 FROM files WHERE id = $1', [f.id])).rowCount).toBe(0);
  });

  it('OPS 주기 정리는 Worker 하나만 실행한다 (advisory lock을 다른 연결이 쥐면 건너뛴다)', async () => {
    let inner: unknown = 'not-run';
    const outer = await withCronLock(h.conn.pool, 'deleted-message-purge', async () => {
      inner = await withCronLock(h.conn.pool, 'deleted-message-purge', async () => 'ran');
      return 'outer';
    });
    expect(outer).toBe('outer');
    expect(inner).toBeNull();
    // 끝나면 풀려서 다음 실행은 잡는다
    expect(await withCronLock(h.conn.pool, 'deleted-message-purge', async () => 1)).toBe(1);
  });
});
