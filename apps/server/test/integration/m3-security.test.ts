import sharp from 'sharp';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LIMITS } from '@weave/shared';
import { cleanupFiles } from '../../src/jobs/cron.js';
import { JobRunner } from '../../src/jobs/runner.js';
import { Publisher } from '../../src/realtime/publisher/publisher.js';
import { createLogger } from '../../src/common/infra/logger.js';
import { avatarSig } from '../../src/modules/users/avatar-url.js';
import {
  doc,
  login,
  resetWriteLimits,
  sleep,
  startHarness,
  waitForJobs,
  type Harness,
  type Session,
} from './harness.js';

// M3 보안 검토 회귀 테스트 (2026-12-09)

let h: Harness;
let alice: Session;
let carol: Session;
let dan: Session;
let wid: string;

beforeAll(async () => {
  h = await startHarness();
  [alice, carol, dan] = await Promise.all([login(h, 'alice'), login(h, 'carol'), login(h, 'dan')]);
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
const channel = async (
  s: Session,
  name: string,
  type: 'public' | 'private',
  members: Session[] = [],
) =>
  (await s.api('POST', W('/channels'), { name, type, memberIds: members.map((m) => m.userId) }))
    .body as { id: string };
const post = (s: Session, cid: string, content: unknown, extra: Record<string, unknown> = {}) =>
  s.api('POST', W(`/channels/${cid}/messages`), {
    clientMsgId: uuidv7(),
    contentJson: typeof content === 'string' ? doc(content) : content,
    ...extra,
  });
const mentionDoc = (uid: string, text: string) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'mention', attrs: { kind: 'user', userId: uid } },
        { type: 'text', text: ` ${text}` },
      ],
    },
  ],
});
const png = (w: number, hh: number) =>
  sharp({ create: { width: w, height: hh, channels: 3, background: { r: 1, g: 2, b: 3 } } })
    .png()
    .toBuffer();
const inject = (method: 'GET' | 'POST', url: string) =>
  h.app
    .getHttpAdapter()
    .getInstance()
    .inject({ method, url: `/api/v1${url}` });

describe('ADM-03 NOTI-04 NOTI-06 내보내진 대화방의 본문이 알림으로 새지 않는다', () => {
  it('ADM-03 NOTI-06 멘션 뒤 비공개 채널에서 내보내지면 그 멘션은 지워지고 이메일에 본문이 들어가지 않는다', async () => {
    const priv = await channel(alice, `sec3-private-${Date.now() % 1e6}`, 'private', [carol]);
    await post(alice, priv.id, mentionDoc(carol.userId, 'TOPSECRET-합병계획'));
    await waitForJobs(h);
    expect(
      (
        await h.conn.pool.query(
          'SELECT 1 FROM mention_inbox WHERE user_id = $1 AND channel_id = $2',
          [carol.userId, priv.id],
        )
      ).rows,
    ).toHaveLength(1);
    expect(
      (await alice.api('DELETE', W(`/channels/${priv.id}/members/${carol.userId}`))).status,
    ).toBe(204);
    expect(
      (
        await h.conn.pool.query(
          'SELECT 1 FROM mention_inbox WHERE user_id = $1 AND channel_id = $2',
          [carol.userId, priv.id],
        )
      ).rows,
    ).toEqual([]);
    const act = await h.conn.pool.query(
      'SELECT read_at FROM activities WHERE user_id = $1 AND channel_id = $2',
      [carol.userId, priv.id],
    );
    expect(act.rows.every((r) => r.read_at !== null)).toBe(true);
    // 이메일 작업을 지금 돌려도 비밀 본문은 나가지 않는다
    await h.conn.pool.query(
      `UPDATE mention_inbox SET created_at = now() - interval '16 minutes' WHERE user_id = $1`,
      [carol.userId],
    );
    await h.conn.pool.query(`UPDATE jobs SET run_at = now() WHERE kind = 'notify.email'`);
    await h.conn.redis.lpush('jobs:wake', '1');
    await waitForJobs(h);
    expect(h.mail.sent.some((m) => m.text.includes('TOPSECRET'))).toBe(false);
  });

  it('ADM-03 NOTI-06 멘션은 남아 있어도(정리 전 경쟁) 보내는 시점에 활성 멤버가 아니면 이메일에 넣지 않는다', async () => {
    const priv = await channel(alice, `sec3-race-${Date.now() % 1e6}`, 'private', [dan]);
    await post(alice, priv.id, mentionDoc(dan.userId, 'RACE-SECRET'));
    await waitForJobs(h);
    // 멤버십만 끊고 mention_inbox는 남긴다 (정리와 메일 작업 사이의 경쟁)
    await h.conn.pool.query(
      'UPDATE channel_members SET left_at = now() WHERE channel_id = $1 AND user_id = $2',
      [priv.id, dan.userId],
    );
    await h.conn.pool.query(
      `UPDATE mention_inbox SET created_at = now() - interval '16 minutes' WHERE user_id = $1`,
      [dan.userId],
    );
    await h.conn.pool.query(
      `UPDATE workspace_members SET last_email_notified_at = NULL WHERE user_id = $1`,
      [dan.userId],
    );
    await h.conn.pool.query(`UPDATE jobs SET run_at = now() WHERE kind = 'notify.email'`);
    await h.conn.redis.lpush('jobs:wake', '1');
    await waitForJobs(h);
    expect(h.mail.sent.some((m) => m.text.includes('RACE-SECRET'))).toBe(false);
  });

  it('ADM-03 NOTI-04 Web Push는 보내기 직전에 멤버십을 다시 확인한다 (그 사이 나갔으면 보내지 않는다)', async () => {
    const priv = await channel(alice, `sec3-push-${Date.now() % 1e6}`, 'private');
    const sub = (
      await carol.api('POST', '/me/push-subscriptions', {
        endpoint: `https://push.example/${carol.userId}/sec3`,
        keys: { p256dh: 'BOr_x-1abc', auth: 'k9_-abc' },
      })
    ).body;
    h.push.sent.length = 0;
    await h.conn.pool.query(
      `INSERT INTO jobs (id, workspace_id, kind, payload) VALUES ($1, $2, 'notify.push', $3)`,
      [
        uuidv7(),
        wid,
        JSON.stringify({
          subscriptionId: sub.id,
          userId: carol.userId,
          payload: {
            v: 1,
            wid,
            channelId: priv.id,
            messageId: uuidv7(),
            threadRootId: null,
            kind: 'mention',
            senderId: alice.userId,
            title: 't',
            body: 'SECRET',
            sound: true,
            tag: 'x',
            createdAt: new Date().toISOString(),
          },
        }),
      ],
    );
    await h.conn.redis.lpush('jobs:wake', '1');
    await waitForJobs(h);
    expect(h.push.sent.filter((p) => p.payload.body === 'SECRET')).toEqual([]);
  });
});

describe('NOTI-04 Web Push endpoint (SSRF)', () => {
  const sub = (s: Session, endpoint: string) =>
    s.api('POST', '/me/push-subscriptions', {
      endpoint,
      keys: { p256dh: 'BOr_x-1abc', auth: 'k9_-abc' },
    });

  it('NOTI-04 허용 목록 밖의 호스트·IP 리터럴·443이 아닌 포트는 구독할 수 없다 (400 PUSH_SUBSCRIPTION_INVALID)', async () => {
    for (const [endpoint, reason] of [
      ['https://127.0.0.1:8443/internal/admin', 'ip_literal'],
      ['https://[::1]/x', 'ip_literal'],
      ['https://internal.corp.example/x', 'host_not_allowed'],
      ['https://push.example.evil.test/x', 'host_not_allowed'],
      ['https://push.example:8443/x', 'port'],
    ] as const) {
      const r = await sub(dan, endpoint);
      expect(r.status).toBe(400);
      expect(r.body.error).toMatchObject({
        code: 'PUSH_SUBSCRIPTION_INVALID',
        details: { reason },
      });
    }
    expect((await sub(dan, `https://push.example/${dan.userId}/ok`)).status).toBe(201);
  });

  it('NOTI-04 다른 사용자가 같은 endpoint를 등록하면 기존 사용자의 구독을 지우고 새로 등록한다', async () => {
    const ep = `https://push.example/shared-browser-${Date.now()}`;
    await sub(carol, ep);
    await sub(dan, ep);
    const { rows } = await h.conn.pool.query(
      'SELECT user_id FROM push_subscriptions WHERE endpoint = $1',
      [ep],
    );
    expect(rows.map((r) => r.user_id)).toEqual([dan.userId]);
  });

  it('NOTI-04 서비스 워커용 본문은 항상 채운다: 미리보기를 숨기면 받는 사람 로케일(en)의 일반 문구', async () => {
    const s = await login(h, 'grace');
    await h.conn.pool.query(`UPDATE users SET locale = 'en' WHERE id = $1`, [s.userId]);
    await s.api('PATCH', '/me/preferences', { notifyShowPreview: false });
    await sub(s, `https://push.example/${s.userId}/en`);
    const dm = (await alice.api('POST', W('/conversations/dm'), { userIds: [s.userId] })).body.id;
    h.push.sent.length = 0;
    await post(alice, dm, '원문은 보이지 않아야 함');
    await waitForJobs(h);
    const p = h.push.sent.find((x) => x.target.endpoint.includes(s.userId))!;
    expect(p.payload.body).toBe('sent you a message');
  });
});

describe('FILE-01 업로드 URL 재사용 (바꿔치기)', () => {
  it('FILE-01 완료한 뒤 같은 업로드 URL로 다른 내용을 올려도 파일(불변 키)은 바뀌지 않는다', async () => {
    const small = await png(10, 10);
    const prep = (
      await carol.api('POST', W('/files'), { name: 'a.png', size: small.length, mime: 'image/png' })
    ).body;
    expect(prep.upload.headers).toEqual({ 'Content-Type': 'image/png' });
    await fetch(prep.upload.url, { method: 'PUT', headers: prep.upload.headers, body: small });
    expect((await carol.api('POST', W(`/files/${prep.file.id}/complete`))).status).toBe(200);
    const big = Buffer.concat([small, Buffer.alloc(2 * 1024 * 1024, 7)]);
    await fetch(prep.upload.url, { method: 'PUT', headers: prep.upload.headers, body: big }).catch(
      () => null,
    );
    await waitForJobs(h, 20_000);
    const { rows } = await h.conn.pool.query(
      'SELECT size, storage_key, status FROM files WHERE id = $1',
      [prep.file.id],
    );
    expect({ size: Number(rows[0].size), status: rows[0].status }).toEqual({
      size: small.length,
      status: 'ready',
    });
    expect((await h.storage.head(rows[0].storage_key))?.size).toBe(small.length);
    // 다시 완료해도 그대로 (멱등)
    expect((await carol.api('POST', W(`/files/${prep.file.id}/complete`))).body.size).toBe(
      small.length,
    );
    // 남은 업로드 키는 URL이 만료된 뒤 정리 작업이 지운다
    await h.conn.pool.query(
      `UPDATE files SET created_at = now() - interval '30 minutes' WHERE id = $1`,
      [prep.file.id],
    );
    await cleanupFiles(h.conn.db, h.storage);
    expect(await h.storage.head(`ws/${wid}/uploads/${prep.file.id}`)).toBeNull();
    expect(await h.storage.head(rows[0].storage_key)).not.toBeNull();
  });

  it('FILE-01 Worker는 처리 직전에 크기를 다시 보고, 다르면 실패로 둔다', async () => {
    const body = await png(20, 20);
    const prep = (
      await carol.api('POST', W('/files'), { name: 'b.png', size: body.length, mime: 'image/png' })
    ).body;
    await fetch(prep.upload.url, { method: 'PUT', headers: prep.upload.headers, body });
    await carol.api('POST', W(`/files/${prep.file.id}/complete`));
    await waitForJobs(h, 20_000);
    await h.conn.pool.query(
      `UPDATE files SET status = 'processing', size = size + 1 WHERE id = $1`,
      [prep.file.id],
    );
    await h.conn.pool.query(
      `INSERT INTO jobs (id, workspace_id, kind, payload) VALUES ($1, $2, 'file.process', $3)`,
      [uuidv7(), wid, JSON.stringify({ fileId: prep.file.id })],
    );
    await h.conn.redis.lpush('jobs:wake', '1');
    await waitForJobs(h, 20_000);
    expect((await carol.api('GET', W(`/files/${prep.file.id}`))).body.status).toBe('failed');
  });

  it('AUTH-06 아바타도 업로드 키로 올리고 불변 키로 옮긴 뒤 처리한다 (완료 뒤 재업로드는 반영되지 않는다)', async () => {
    const s = await login(h, 'henry');
    const body = await png(100, 100);
    const prep = (await s.api('POST', '/me/avatar', { size: body.length, mime: 'image/png' })).body;
    expect(prep.upload.url).toContain(`/users/${s.userId}/avatar/uploads/`);
    await fetch(prep.upload.url, { method: 'PUT', headers: prep.upload.headers, body });
    await s.api('POST', '/me/avatar/complete', { uploadId: prep.uploadId });
    await fetch(prep.upload.url, {
      method: 'PUT',
      headers: prep.upload.headers,
      body: Buffer.from('<html>evil</html>'),
    }).catch(() => null);
    await waitForJobs(h, 20_000);
    expect((await s.api('GET', '/me')).body.avatarUrls).not.toBeNull();
  });
});

describe('AUTH-06 아바타 URL 만료', () => {
  it('AUTH-06 URL에 만료가 들어가고 응답 expiresAt과 같다. 지난 만료·바꾼 만료는 404, 같은 날에는 같은 URL', async () => {
    const s = await login(h, 'iris');
    const body = await png(64, 64);
    const prep = (await s.api('POST', '/me/avatar', { size: body.length, mime: 'image/png' })).body;
    await fetch(prep.upload.url, { method: 'PUT', headers: prep.upload.headers, body });
    await s.api('POST', '/me/avatar/complete', { uploadId: prep.uploadId });
    await waitForJobs(h, 20_000);
    const me = (await s.api('GET', '/me')).body;
    const u = new URL(me.avatarUrls.s72);
    const exp = Number(u.searchParams.get('exp'));
    expect(new Date(exp * 1000).toISOString()).toBe(me.avatarUrls.expiresAt);
    const left = exp * 1000 - Date.now();
    expect(left).toBeGreaterThan(24 * 3_600_000 - 60_000);
    expect(left).toBeLessThanOrEqual(48 * 3_600_000);
    expect((await s.api('GET', '/me')).body.avatarUrls.s72).toBe(me.avatarUrls.s72);
    const path = u.pathname.replace(/^\/api\/v1/, '');
    expect((await inject('GET', `${path}${u.search}`)).statusCode).toBe(200);
    // 만료를 늘리면 서명이 맞지 않는다
    expect(
      (await inject('GET', `${path}?exp=${exp + 86_400}&sig=${u.searchParams.get('sig')}`))
        .statusCode,
    ).toBe(404);
    // 지난 만료는 서명이 맞아도 거절
    const past = Math.floor(Date.now() / 1000) - 10;
    const version = Number(path.split('/')[3]);
    expect(
      (await inject('GET', `${path}?exp=${past}&sig=${avatarSig(s.userId, version, 72, past)}`))
        .statusCode,
    ).toBe(404);
  });

  it('AUTH-06 ADM-04 공개 아바타 엔드포인트는 IP당 분당 600번까지', async () => {
    await h.conn.redis.set('rl:avatar-get:127.0.0.1', '600', 'EX', 60);
    const r = await inject('GET', `/avatars/${uuidv7()}/1/72.webp?exp=1&sig=x`);
    expect(r.statusCode).toBe(429);
    await h.conn.redis.del('rl:avatar-get:127.0.0.1');
  });
});

describe('SRCH-01 SRCH-02 검색 남용', () => {
  const S = (s: Session, q: string) =>
    s.api('GET', W(`/search/messages?q=${encodeURIComponent(q)}`));

  it(`SRCH-01 검색어는 단어·문구 합쳐 ${LIMITS.searchTermsMax}개, from:·in:은 각각 ${LIMITS.searchModifierTargetsMax}개까지`, async () => {
    const words = Array.from({ length: LIMITS.searchTermsMax + 1 }, (_, i) => `단어${i}`).join(' ');
    expect((await S(dan, words)).status).toBe(400);
    const froms = Array.from(
      { length: LIMITS.searchModifierTargetsMax + 1 },
      (_, i) => `from:@u${i}`,
    ).join(' ');
    expect((await S(dan, `배포 ${froms}`)).status).toBe(400);
    const ins = Array.from(
      { length: LIMITS.searchModifierTargetsMax + 1 },
      (_, i) => `in:#c${i}`,
    ).join(' ');
    expect((await S(dan, `배포 ${ins}`)).status).toBe(400);
    expect(
      (await S(dan, Array.from({ length: LIMITS.searchTermsMax }, (_, i) => `단어${i}`).join(' ')))
        .status,
    ).toBe(200);
  });

  it('SRCH-01 구두점만 있는 토큰은 무시하고 안내하며, 1글자 판정은 공백을 뺀 글자 단위', async () => {
    const r = (await S(dan, '!!! %% 배포')).body;
    expect(r.issues.map((i: { token: string }) => i.token)).toEqual(['!!!', '%%']);
    expect(r.narrowedToRecent).toBe(false);
    expect((await S(dan, '"배 "')).body.narrowedToRecent).toBe(true);
    expect((await S(dan, '!!!')).body).toMatchObject({ hits: [], narrowedToRecent: false });
  });
});

describe('NOTI-04 작업 레인: 한 종류가 막혀도 다른 작업은 계속 돈다', () => {
  it('NOTI-04 푸시 발송이 응답 없이 막혀 있어도 알림 대상 계산(notify.message 레인)은 처리된다', async () => {
    // 하네스의 처리기를 멈추고, 푸시 처리기가 영원히 끝나지 않는 처리기로 바꾼 실행기를 따로 띄운다
    await h.jobs.stop();
    let processed = 0;
    let blocked = 0;
    const runner = new JobRunner({
      db: h.conn.db,
      publisher: new Publisher(h.conn.db, h.conn),
      blocking: h.conn.redis.duplicate(),
      logger: createLogger('worker', 'silent'),
      lanes: [
        { name: 'push', kinds: ['notify.push'], concurrency: 1 },
        { name: 'notify', kinds: ['notify.message'], concurrency: 1 },
      ],
      handlers: {
        'notify.push': {
          external: true,
          run: () => {
            blocked++;
            return new Promise(() => {});
          },
        },
        'notify.message': async () => void processed++,
      } as never,
    });
    await h.conn.pool.query(`DELETE FROM jobs`);
    for (const kind of ['notify.push', 'notify.push', 'notify.message', 'notify.message'])
      await h.conn.pool.query(
        `INSERT INTO jobs (id, workspace_id, kind, payload) VALUES ($1, $2, $3, '{}')`,
        [uuidv7(), wid, kind],
      );
    runner.start();
    for (let i = 0; i < 60 && processed < 2; i++) await sleep(50);
    expect(blocked).toBe(1);
    expect(processed).toBe(2);
    // 막힌 루프는 끝나지 않으므로 stop을 기다리지 않는다 (프로세스 종료 시 정리)
    void runner.stop();
  });
});
