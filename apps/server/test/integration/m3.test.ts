import sharp from 'sharp';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanupFiles } from '../../src/jobs/cron.js';
import { unsubscribeToken } from '../../src/modules/notifications/unsubscribe.js';
import {
  connectWs,
  doc,
  login,
  resetWriteLimits,
  sleep,
  startHarness,
  waitForJobs,
  type Harness,
  type Session,
} from './harness.js';

let h: Harness;
let alice: Session; // sae-a 소유자
let bob: Session; // 관리자
let carol: Session;
let dan: Session;
let erin: Session;
let wid: string;

beforeAll(async () => {
  h = await startHarness();
  [alice, bob, carol, dan, erin] = await Promise.all([
    login(h, 'alice'),
    login(h, 'bob'),
    login(h, 'carol'),
    login(h, 'dan'),
    login(h, 'erin'),
  ]);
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
const EMPTY = { type: 'doc', content: [{ type: 'paragraph' }] };
async function channel(
  s: Session,
  name: string,
  type: 'public' | 'private',
  members: Session[] = [],
) {
  const r = await s.api('POST', W('/channels'), {
    name,
    type,
    memberIds: members.map((m) => m.userId),
  });
  if (r.status !== 201) throw new Error(`channel ${r.status}`);
  return r.body as { id: string };
}
const post = (s: Session, cid: string, content: unknown, extra: Record<string, unknown> = {}) =>
  s.api('POST', W(`/channels/${cid}/messages`), {
    clientMsgId: uuidv7(),
    contentJson: typeof content === 'string' ? doc(content) : content,
    ...extra,
  });
const eventSeq = async () =>
  Number(
    (
      await h.conn.pool.query(
        'SELECT last_seq FROM workspace_event_counters WHERE workspace_id = $1',
        [wid],
      )
    ).rows[0].last_seq,
  );
const eventsSince = async (since: number, type: string) =>
  (
    await h.conn.pool.query(
      `SELECT audience_kind, audience_id, payload FROM events WHERE workspace_id = $1 AND seq > $2 AND type = $3 ORDER BY seq`,
      [wid, since, type],
    )
  ).rows as Array<{ audience_kind: string; audience_id: string | null; payload: any }>;

const jpeg = (w: number, hgt: number) =>
  sharp({ create: { width: w, height: hgt, channels: 3, background: { r: 0, g: 119, b: 200 } } })
    .jpeg()
    .withExif({ IFD0: { Artist: 'GPS-SECRET-ARTIST', Copyright: 'weave' } })
    .toBuffer();

/** FILE-01 업로드 전체 흐름: 준비 → 스토리지에 직접 PUT → 완료 */
async function upload(
  s: Session,
  name: string,
  mime: string,
  body: Buffer,
  opts: { complete?: boolean } = {},
) {
  const prep = await s.api('POST', W('/files'), { name, size: body.length, mime });
  if (prep.status !== 201) throw new Error(`prepare ${prep.status} ${JSON.stringify(prep.body)}`);
  const put = await fetch(prep.body.upload.url, {
    method: 'PUT',
    headers: prep.body.upload.headers,
    body,
  });
  if (!put.ok) throw new Error(`put ${put.status}`);
  if (opts.complete === false) return prep.body.file;
  const done = await s.api('POST', W(`/files/${prep.body.file.id}/complete`));
  if (done.status !== 200) throw new Error(`complete ${done.status}`);
  return done.body;
}
const urls = (s: Session, items: unknown[]) => s.api('POST', W('/files/urls'), { items });

describe('FILE-01 ~ 06 파일', () => {
  let cid: string;
  beforeAll(async () => {
    cid = (await channel(alice, 'm3-files', 'public', [carol, dan])).id;
  });

  it('FILE-01 FILE-02 FILE-06 Presigned PUT으로 올리고 완료하면 Worker가 실제 형식·크기를 확인하고 360/720/1440 썸네일을 EXIF 없이 만든다', async () => {
    const f = await upload(carol, '현장사진.jpg', 'image/jpeg', await jpeg(2000, 1000));
    expect(f).toMatchObject({ status: 'processing', name: '현장사진.jpg', messageId: null });
    await waitForJobs(h, 20_000);
    const ready = (await carol.api('GET', W(`/files/${f.id}`))).body;
    expect(ready).toMatchObject({
      status: 'ready',
      previewKind: 'image',
      mime: 'image/jpeg',
      width: 2000,
      height: 1000,
      attachmentOnly: false,
    });
    expect(ready.thumbSizes).toEqual([360, 720, 1440]);
    const [thumb] = (await urls(carol, [{ fileId: f.id, variant: 'thumb_360' }])).body.urls;
    const img = Buffer.from(await (await fetch(thumb.url)).arrayBuffer());
    const meta = await sharp(img).metadata();
    expect(meta.format).toBe('webp');
    expect(Math.max(meta.width!, meta.height!)).toBe(360);
    expect(meta.exif).toBeUndefined();
    expect(img.includes(Buffer.from('GPS-SECRET-ARTIST'))).toBe(false);
  });

  it('FILE-01 워크스페이스 한도를 넘는 파일은 업로드 전에 413, 모양이 틀린 형식은 415', async () => {
    const r = await carol.api('POST', W('/files'), {
      name: 'big.zip',
      size: 101 * 1024 * 1024,
      mime: 'application/zip',
    });
    expect(r.status).toBe(413);
    expect(r.body.error).toMatchObject({
      code: 'FILE_TOO_LARGE',
      details: { maxBytes: 100 * 1024 * 1024 },
    });
    expect(
      (await carol.api('POST', W('/files'), { name: 'x', size: 1, mime: 'not a mime' })).status,
    ).toBe(415);
  });

  it('FILE-01 올리기 전에 완료하거나 크기가 다르면 409 FILE_UPLOAD_INCOMPLETE, 남의 파일 완료는 404', async () => {
    const prep = (
      await carol.api('POST', W('/files'), { name: 'a.txt', size: 10, mime: 'text/plain' })
    ).body;
    const early = await carol.api('POST', W(`/files/${prep.file.id}/complete`));
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('FILE_UPLOAD_INCOMPLETE');
    await fetch(prep.upload.url, { method: 'PUT', headers: prep.upload.headers, body: 'short' });
    expect((await carol.api('POST', W(`/files/${prep.file.id}/complete`))).status).toBe(409);
    expect((await dan.api('POST', W(`/files/${prep.file.id}/complete`))).status).toBe(404);
  });

  it('FILE-01 첨부해서 보내면 메시지·이벤트에 files가 있고, 파일만 보내도 된다. 남의 파일·완료 전·이미 붙은 파일은 409', async () => {
    const a = await upload(
      carol,
      '보고서.pdf',
      'application/pdf',
      Buffer.from('%PDF-1.4\n%fake\n'),
    );
    const b = await upload(carol, '메모.txt', 'text/plain', Buffer.from('메모'));
    const since = await eventSeq();
    const m = await post(carol, cid, EMPTY, { fileIds: [b.id, a.id] });
    expect(m.status).toBe(201);
    expect(m.body.files.map((f: { id: string }) => f.id)).toEqual([b.id, a.id]);
    const [created] = await eventsSince(since, 'message.created');
    expect(created!.payload.message.files.map((f: { id: string }) => f.id)).toEqual([b.id, a.id]);
    const { rows } = await h.conn.pool.query('SELECT has_files FROM messages WHERE id = $1', [
      m.body.id,
    ]);
    expect(rows[0].has_files).toBe(true);

    const again = await post(carol, cid, 'x', { fileIds: [a.id] });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({
      code: 'FILE_NOT_ATTACHABLE',
      details: { fileIds: [a.id] },
    });
    const mine = await upload(dan, 'dan.txt', 'text/plain', Buffer.from('d'));
    expect((await post(carol, cid, 'x', { fileIds: [mine.id] })).status).toBe(409);
    const pending = await upload(carol, 'p.txt', 'text/plain', Buffer.from('p'), {
      complete: false,
    });
    expect((await post(carol, cid, 'x', { fileIds: [pending.id] })).status).toBe(409);
    expect((await post(carol, cid, EMPTY)).status).toBe(400); // 파일도 본문도 없으면 거절
  });

  it('FILE-02 첨부의 처리가 끝나면 message.updated(대화방 멤버)로 썸네일 정보가 온다', async () => {
    const f = await upload(carol, 'small.jpg', 'image/jpeg', await jpeg(300, 200));
    await waitForJobs(h, 20_000);
    const m = (await post(carol, cid, '사진', { fileIds: [f.id] })).body;
    // 처리가 메시지보다 늦게 끝나는 경우를 그대로 만든다: 붙인 뒤 다시 처리 중으로 돌리고 작업을 넣는다
    await h.conn.pool.query(
      `UPDATE files SET status = 'processing', thumb_sizes = '{}' WHERE id = $1`,
      [f.id],
    );
    await h.conn.pool.query(
      `INSERT INTO jobs (id, workspace_id, kind, payload) VALUES ($1, $2, 'file.process', $3)`,
      [uuidv7(), wid, JSON.stringify({ fileId: f.id })],
    );
    const since = await eventSeq();
    await h.conn.redis.lpush('jobs:wake', '1');
    await waitForJobs(h, 20_000);
    const upd = (await eventsSince(since, 'message.updated')).find(
      (e) => e.payload.message.id === m.id,
    );
    expect(upd).toMatchObject({ audience_kind: 'channel', audience_id: cid });
    expect(upd!.payload.message.files[0]).toMatchObject({
      status: 'ready',
      width: 300,
      height: 200,
      thumbSizes: [360],
    });
  });

  it('FILE-06 확장자를 속인 실행 파일·SVG·HTML은 미리보기를 막고 항상 attachment로 내려준다', async () => {
    const exe = await upload(
      carol,
      '사진.png',
      'image/png',
      Buffer.concat([
        Buffer.from('MZ'),
        Buffer.alloc(200),
        Buffer.from('PE\0\0'),
        Buffer.alloc(200),
      ]),
    );
    const svg = await upload(
      carol,
      'logo.svg',
      'image/svg+xml',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    );
    const html = await upload(
      carol,
      'page.html',
      'text/html',
      Buffer.from('<script>alert(1)</script>'),
    );
    await waitForJobs(h, 20_000);
    for (const f of [exe, svg, html]) {
      const d = (await carol.api('GET', W(`/files/${f.id}`))).body;
      expect(d).toMatchObject({ previewKind: 'none', attachmentOnly: true, thumbSizes: [] });
      const r = (
        await urls(carol, [
          { fileId: f.id, variant: 'original' },
          { fileId: f.id, variant: 'thumb_360' },
        ])
      ).body.urls;
      expect(r.map((u: { variant: string }) => u.variant)).toEqual(['original']);
      const res = await fetch(r[0].url);
      expect(res.headers.get('content-disposition')).toMatch(/^attachment;/);
      expect(res.headers.get('content-type')).toBe('application/octet-stream');
    }
  });

  it('FILE-03 서명 URL: 이미지 원본은 inline(5분), download는 attachment, 썸네일은 1시간 안에 같은 URL', async () => {
    const f = await upload(carol, 'view.jpg', 'image/jpeg', await jpeg(500, 500));
    await waitForJobs(h, 20_000);
    const r = (
      await urls(carol, [
        { fileId: f.id, variant: 'original' },
        { fileId: f.id, variant: 'original', download: true },
        { fileId: f.id, variant: 'thumb_360' },
      ])
    ).body.urls;
    expect((await fetch(r[0].url)).headers.get('content-disposition')).toMatch(/^inline;/);
    expect((await fetch(r[1].url)).headers.get('content-disposition')).toMatch(/^attachment;/);
    const left = new Date(r[0].expiresAt).getTime() - Date.now();
    expect(left).toBeGreaterThan(4 * 60_000);
    expect(left).toBeLessThanOrEqual(5 * 60_000);
    const again = (await urls(carol, [{ fileId: f.id, variant: 'thumb_360' }])).body.urls[0];
    expect(again.url).toBe(r[2].url);
    expect(new Date(r[2].expiresAt).getTime() - Date.now()).toBeGreaterThan(59 * 60_000);
  });

  it('FILE-03 ADM-03 비공개 채널 첨부는 멤버가 아니면 404·URL을 주지 않고, 공개 채널 첨부는 미리보기처럼 볼 수 있다. 붙기 전 파일은 올린 사람만', async () => {
    const priv = await channel(alice, 'm3-files-private', 'private', [carol]);
    const secret = await upload(carol, 'secret.txt', 'text/plain', Buffer.from('비밀'));
    await post(carol, priv.id, '비밀 파일', { fileIds: [secret.id] });
    expect((await erin.api('GET', W(`/files/${secret.id}`))).status).toBe(404);
    expect((await urls(erin, [{ fileId: secret.id, variant: 'original' }])).body.urls).toEqual([]);
    expect((await alice.api('GET', W(`/files/${secret.id}`))).status).toBe(200);
    const pub = await upload(carol, 'pub.txt', 'text/plain', Buffer.from('공개'));
    expect((await erin.api('GET', W(`/files/${pub.id}`))).status).toBe(404); // 아직 붙지 않음
    await post(carol, cid, '공개 파일', { fileIds: [pub.id] });
    expect((await erin.api('GET', W(`/files/${pub.id}`))).status).toBe(200);
    expect((await urls(erin, [{ fileId: pub.id, variant: 'original' }])).body.urls).toHaveLength(1);
  });

  it('FILE-04 대화방 파일 목록은 최신순, 지운 첨부·지운 메시지의 첨부는 빠지고 커서로 이어진다', async () => {
    const c = await channel(alice, 'm3-file-list', 'public', [carol]);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const f = await upload(carol, `f${i}.txt`, 'text/plain', Buffer.from(`${i}`));
      await post(carol, c.id, `파일 ${i}`, { fileIds: [f.id] });
      ids.push(f.id);
    }
    const p1 = (await alice.api('GET', W(`/channels/${c.id}/files?limit=2`))).body;
    expect(p1.files.map((f: { id: string }) => f.id)).toEqual([ids[2], ids[1]]);
    const p2 = (
      await alice.api('GET', W(`/channels/${c.id}/files?limit=2&cursor=${p1.nextCursor}`))
    ).body;
    expect(p2.files.map((f: { id: string }) => f.id)).toEqual([ids[0]]);
    await carol.api('DELETE', W(`/files/${ids[1]}`));
    expect(
      (await alice.api('GET', W(`/channels/${c.id}/files`))).body.files.map(
        (f: { id: string }) => f.id,
      ),
    ).toEqual([ids[2], ids[0]]);
  });

  it('FILE-05 첨부만 지우면 message.updated가 가고, 본문 없는 메시지의 마지막 첨부는 409. 남의 첨부는 관리자만', async () => {
    const f1 = await upload(carol, 'only.txt', 'text/plain', Buffer.from('1'));
    const onlyFile = (await post(carol, cid, EMPTY, { fileIds: [f1.id] })).body;
    const last = await carol.api('DELETE', W(`/files/${f1.id}`));
    expect(last.status).toBe(409);
    expect(last.body.error.code).toBe('FILE_LAST_ATTACHMENT');
    const f2 = await upload(carol, 'with-text.txt', 'text/plain', Buffer.from('2'));
    const m = (await post(carol, cid, '본문 있음', { fileIds: [f2.id] })).body;
    expect((await dan.api('DELETE', W(`/files/${f2.id}`))).status).toBe(403);
    const since = await eventSeq();
    expect((await bob.api('DELETE', W(`/files/${f2.id}`))).status).toBe(204);
    const [upd] = await eventsSince(since, 'message.updated');
    expect(upd!.payload.message).toMatchObject({ id: m.id, files: [] });
    void onlyFile;
  });

  it('MSG-06 FILE-05 메시지를 지우면 첨부도 지워지고, 유예가 지나면 스토리지에서도 정리된다', async () => {
    const f = await upload(carol, 'gone.jpg', 'image/jpeg', await jpeg(400, 300));
    await waitForJobs(h, 20_000);
    const m = (await post(carol, cid, '지울 메시지', { fileIds: [f.id] })).body;
    expect((await carol.api('DELETE', W(`/messages/${m.id}`))).status).toBe(204);
    expect((await carol.api('GET', W(`/files/${f.id}`))).status).toBe(404);
    const keys = [`ws/${wid}/files/${f.id}/original`, `ws/${wid}/files/${f.id}/thumb_360.webp`];
    expect(await h.storage.head(keys[0]!)).not.toBeNull();
    await h.conn.pool.query(
      `UPDATE files SET deleted_at = now() - interval '25 hours' WHERE id = $1`,
      [f.id],
    );
    expect(await cleanupFiles(h.conn.db, h.storage)).toBeGreaterThanOrEqual(1);
    for (const k of keys) expect(await h.storage.head(k)).toBeNull();
    // 24시간 안에 붙지 않은 업로드도 지움 표시된다
    const stray = await upload(carol, 'stray.txt', 'text/plain', Buffer.from('s'));
    await h.conn.pool.query(
      `UPDATE files SET created_at = now() - interval '25 hours' WHERE id = $1`,
      [stray.id],
    );
    await cleanupFiles(h.conn.db, h.storage);
    const { rows } = await h.conn.pool.query('SELECT deleted_at FROM files WHERE id = $1', [
      stray.id,
    ]);
    expect(rows[0].deleted_at).not.toBeNull();
  });
});

describe('AUTH-06 아바타', () => {
  it('AUTH-06 올리면 Worker가 정사각형 32/72/192를 만들고 user.updated로 서명 URL이 퍼진다. 서명이 틀리거나 이전 버전이면 404', async () => {
    const s = await login(h, 'kate');
    const body = await jpeg(800, 400);
    const prep = (await s.api('POST', '/me/avatar', { size: body.length, mime: 'image/jpeg' }))
      .body;
    await fetch(prep.upload.url, { method: 'PUT', headers: prep.upload.headers, body });
    const since = await eventSeq();
    expect((await s.api('POST', '/me/avatar/complete', { uploadId: prep.uploadId })).status).toBe(
      200,
    );
    await waitForJobs(h, 20_000);
    const me = (await s.api('GET', '/me')).body;
    expect(me.avatarUrls).toMatchObject({
      s32: expect.any(String),
      s72: expect.any(String),
      s192: expect.any(String),
    });
    expect(me.avatarUrl).toBe(me.avatarUrls.s192);
    const ev = (await eventsSince(since, 'user.updated')).find(
      (e) => e.payload.user.id === s.userId,
    );
    expect(ev!.payload.user.avatarUrls.s72).toBe(me.avatarUrls.s72);
    const path = (u: string) => new URL(u).pathname.replace(/^\/api\/v1/, '') + new URL(u).search;
    const res = await h.app
      .getHttpAdapter()
      .getInstance()
      .inject({ method: 'GET', url: `/api/v1${path(me.avatarUrls.s72)}` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
    const meta = await sharp(res.rawPayload).metadata();
    expect([meta.width, meta.height]).toEqual([72, 72]);
    const bad = path(me.avatarUrls.s72).replace(/sig=.{4}/, 'sig=AAAA');
    expect(
      (
        await h.app
          .getHttpAdapter()
          .getInstance()
          .inject({ method: 'GET', url: `/api/v1${bad}` })
      ).statusCode,
    ).toBe(404);
    // 지우면 URL이 사라지고 이전 URL도 404
    expect((await s.api('DELETE', '/me/avatar')).body.avatarUrls).toBeNull();
    expect(
      (
        await h.app
          .getHttpAdapter()
          .getInstance()
          .inject({ method: 'GET', url: `/api/v1${path(me.avatarUrls.s72)}` })
      ).statusCode,
    ).toBe(404);
  });

  it('AUTH-06 이미지가 아닌 내용·5MB 초과·허용하지 않는 형식은 아바타가 되지 않는다', async () => {
    const s = await login(h, 'leo');
    expect(
      (await s.api('POST', '/me/avatar', { size: 6 * 1024 * 1024, mime: 'image/png' })).status,
    ).toBe(400);
    expect((await s.api('POST', '/me/avatar', { size: 10, mime: 'image/svg+xml' })).status).toBe(
      400,
    );
    const fake = Buffer.from('<html>not an image</html>');
    const prep = (await s.api('POST', '/me/avatar', { size: fake.length, mime: 'image/png' })).body;
    await fetch(prep.upload.url, { method: 'PUT', headers: prep.upload.headers, body: fake });
    await s.api('POST', '/me/avatar/complete', { uploadId: prep.uploadId });
    await waitForJobs(h, 20_000);
    expect((await s.api('GET', '/me')).body.avatarUrls).toBeNull();
    // 남의 업로드 ID로 완료할 수 없다
    expect(
      (await alice.api('POST', '/me/avatar/complete', { uploadId: prep.uploadId })).status,
    ).toBe(404);
  });
});

describe('SRCH-01 ~ 06 검색', () => {
  let pub: string;
  let priv: string;
  beforeAll(async () => {
    pub = (await channel(alice, 'm3-search', 'public', [carol, dan])).id;
    priv = (await channel(alice, 'm3-search-private', 'private', [carol])).id;
    await post(alice, pub, '오늘 배포했습니다 검색테스트');
    await post(carol, pub, '배포 일정 공유 검색테스트');
    await post(alice, priv, '비밀 배포 검색테스트');
  });
  const S = (s: Session, q: string, extra = '') =>
    s.api('GET', W(`/search/messages?q=${encodeURIComponent(q)}${extra}`));

  it('SRCH-01 한글 부분 일치("배포" → "배포했습니다")와 검색어 강조 구간', async () => {
    const r = (await S(dan, '배포 검색테스트')).body;
    const texts = r.hits.map((x: { message: { contentText: string } }) => x.message.contentText);
    expect(texts).toEqual(
      expect.arrayContaining(['오늘 배포했습니다 검색테스트', '배포 일정 공유 검색테스트']),
    );
    const hit = r.hits.find((x: { message: { contentText: string } }) =>
      x.message.contentText.startsWith('오늘'),
    );
    expect(hit.highlights).toEqual([
      { start: 3, end: 5 },
      { start: 10, end: 15 },
    ]);
    expect(hit.channel).toMatchObject({ id: pub, name: 'm3-search' });
    expect(hit.isThreadReply).toBe(false);
  });

  it('SRCH-01 SRCH-06 ADM-03 볼 수 없는 비공개 채널은 결과에 없고, 내보내지면 바로 빠진다', async () => {
    expect((await S(dan, '비밀 배포')).body.hits).toEqual([]);
    expect((await S(carol, '비밀 배포')).body.hits).toHaveLength(1);
    await alice.api('DELETE', W(`/channels/${priv}/members/${carol.userId}`));
    expect((await S(carol, '비밀 배포')).body.hits).toEqual([]);
  });

  it('SRCH-06 MSG-06 편집·삭제는 바로 검색에 반영된다', async () => {
    const m = (await post(alice, pub, '고칠문장 원래')).body;
    expect((await S(alice, '고칠문장')).body.hits).toHaveLength(1);
    await alice.api('PATCH', W(`/messages/${m.id}`), { contentJson: doc('바뀐문장 새로') });
    expect((await S(alice, '고칠문장')).body.hits).toHaveLength(0);
    expect((await S(alice, '바뀐문장')).body.hits).toHaveLength(1);
    await alice.api('DELETE', W(`/messages/${m.id}`));
    expect((await S(alice, '바뀐문장')).body.hits).toHaveLength(0);
  });

  it('SRCH-02 from:@이름, in:#채널, "정확한 문구", is:thread, has:file를 서버가 해석하고 resolved로 알려준다', async () => {
    const me = (await carol.api('GET', '/me')).body;
    const r = (await S(dan, `검색테스트 from:@${me.name} in:#m3-search`)).body;
    expect(r.hits.map((x: { message: { userId: string } }) => x.message.userId)).toEqual([
      carol.userId,
    ]);
    expect(r.resolved.from).toEqual([{ token: me.name, ids: [carol.userId] }]);
    expect(r.resolved.inChannels).toEqual([{ token: 'm3-search', ids: [pub] }]);
    // 시드에도 "일정 공유"가 들어간 문장이 있어 이 채널로 좁힌다
    expect((await S(dan, '"일정 공유" in:#m3-search')).body.hits).toHaveLength(1);
    expect((await S(dan, '"공유 일정" in:#m3-search')).body.hits).toHaveLength(0);
    const root = (await post(alice, pub, '스레드루트')).body;
    await post(carol, pub, '스레드답글찾기', { threadRootId: root.id });
    const th = (await S(dan, '스레드답글찾기 is:thread')).body.hits;
    expect(th).toHaveLength(1);
    expect(th[0].isThreadReply).toBe(true);
    expect((await S(dan, '배포 has:file')).body.hits).toEqual([]);
  });

  it('SRCH-02 해석하지 못한 사람·채널이면 결과 0건, 잘못된 날짜는 issues로 안내하고 무시한다', async () => {
    const r = (await S(dan, '배포 from:@없는사람')).body;
    expect(r.hits).toEqual([]);
    expect(r.resolved.from).toEqual([{ token: '없는사람', ids: [] }]);
    // 볼 수 없는 비공개 채널 이름도 해석하지 않는다
    expect((await S(dan, '배포 in:#m3-search-private')).body.resolved.inChannels[0].ids).toEqual(
      [],
    );
    const bad = (await S(dan, '검색테스트 on:2026-02-30')).body;
    expect(bad.issues).toEqual([{ token: 'on:2026-02-30', code: 'invalid_date' }]);
    expect(bad.hits.length).toBeGreaterThan(0);
  });

  it('SRCH-02 before/after/on 날짜 경계는 검색하는 사람의 시간대 기준', async () => {
    const m = (await post(alice, pub, '시간대경계메시지')).body;
    // 2026-12-08 23:30 KST = 2026-12-08T14:30Z (서울 기준 8일, UTC 기준도 8일) → 15:30Z로 옮기면 서울 9일 00:30
    await h.conn.pool.query(
      `UPDATE messages SET created_at = '2026-12-08T15:30:00Z' WHERE id = $1`,
      [m.id],
    );
    await dan.api('PATCH', '/me', { timezone: 'Asia/Seoul' });
    expect((await S(dan, '시간대경계메시지 on:2026-12-09')).body.hits).toHaveLength(1);
    expect((await S(dan, '시간대경계메시지 on:2026-12-08')).body.hits).toHaveLength(0);
    expect((await S(dan, '시간대경계메시지 after:2026-12-08')).body.hits).toHaveLength(1);
    expect((await S(dan, '시간대경계메시지 before:2026-12-09')).body.hits).toHaveLength(0);
    await dan.api('PATCH', '/me', { timezone: 'UTC' });
    expect((await S(dan, '시간대경계메시지 on:2026-12-08')).body.hits).toHaveLength(1);
  });

  it('SRCH-01 최신순 정렬과 커서, 1글자 검색어는 최근 90일로 좁힌다', async () => {
    for (let i = 0; i < 3; i++) await post(alice, pub, `커서검색 ${i}`);
    const p1 = (await S(alice, '커서검색', '&sort=recent&limit=2')).body;
    expect(p1.hits.map((x: { message: { contentText: string } }) => x.message.contentText)).toEqual(
      ['커서검색 2', '커서검색 1'],
    );
    const p2 = (await S(alice, '커서검색', `&sort=recent&limit=2&cursor=${p1.nextCursor}`)).body;
    expect(p2.hits.map((x: { message: { contentText: string } }) => x.message.contentText)).toEqual(
      ['커서검색 0'],
    );
    expect((await S(alice, '배')).body.narrowedToRecent).toBe(true);
    expect((await S(alice, '배포')).body.narrowedToRecent).toBe(false);
  });

  it('SRCH-04 파일명·채널·사람 탭 검색 (볼 수 있는 것만)', async () => {
    const f = await upload(carol, '분기실적보고서.pdf', 'application/pdf', Buffer.from('%PDF-1.4'));
    await post(carol, pub, '보고서', { fileIds: [f.id] });
    const hidden = await upload(
      carol,
      '분기실적비밀.pdf',
      'application/pdf',
      Buffer.from('%PDF-1.4'),
    );
    await post(alice, priv, '숨김', {});
    await h.conn.pool.query(
      `UPDATE files SET message_id = (SELECT id FROM messages WHERE channel_id = $1 ORDER BY seq DESC LIMIT 1), channel_id = $1 WHERE id = $2`,
      [priv, hidden.id],
    );
    const files = (await dan.api('GET', W('/search/files?q=분기실적'))).body.files;
    expect(files.map((x: { id: string }) => x.id)).toEqual([f.id]);
    expect((await dan.api('GET', W('/search/files?q=분기실적&kind=image'))).body.files).toEqual([]);
    const chans = (await dan.api('GET', W('/search/channels?q=m3-search'))).body.channels;
    expect(chans.map((c: { name: string }) => c.name)).toEqual(['m3-search']);
    const me = (await carol.api('GET', '/me')).body;
    const people = (
      await dan.api('GET', W(`/search/people?q=${encodeURIComponent(me.title ?? me.name)}`))
    ).body.users;
    expect(people.map((u: { id: string }) => u.id)).toContain(carol.userId);
  });

  it('SRCH-05 최근 검색어는 10개, 최근 순, 하나씩 지울 수 있다', async () => {
    const s = await login(h, 'mia');
    for (let i = 0; i < 12; i++) await S(s, `최근${i}`);
    await S(s, '최근3');
    const r = (await s.api('GET', W('/search/recent'))).body.queries.map(
      (q: { query: string }) => q.query,
    );
    expect(r).toHaveLength(10);
    expect(r[0]).toBe('최근3');
    expect(r).not.toContain('최근0');
    expect(
      (await s.api('DELETE', W(`/search/recent?q=${encodeURIComponent('최근3')}`))).status,
    ).toBe(204);
    expect(
      (await s.api('GET', W('/search/recent'))).body.queries.map((q: { query: string }) => q.query),
    ).not.toContain('최근3');
  });
});

describe('NOTI-03 ~ 06 알림', () => {
  const pushTo = (uid: string) =>
    h.push.sent.filter((p) => p.payload.senderId && p.target.endpoint.includes(uid));
  const subscribe = (s: Session, tag = 'a') =>
    s.api('POST', '/me/push-subscriptions', {
      endpoint: `https://push.example/${s.userId}/${tag}`,
      keys: { p256dh: 'BOr_x-1abc', auth: 'k9_-abc' },
    });
  const dmWith = async (from: Session, to: Session) =>
    (await from.api('POST', W('/conversations/dm'), { userIds: [to.userId] })).body.id as string;

  it('NOTI-03 워크스페이스별 알림 설정·사용자 설정을 바꾸고 bootstrap에 담긴다', async () => {
    const r = await carol.api('PATCH', W('/me/notifications'), {
      notifyDefault: 'all',
      keywords: ['배포', 'Deploy', 'deploy'],
    });
    expect(r.body).toEqual({
      notifyDefault: 'all',
      notifyThreads: 'all',
      keywords: ['배포', 'deploy'],
      emailNotify: true,
    });
    expect((await carol.api('GET', W('/bootstrap'))).body.notifications).toMatchObject({
      notifyDefault: 'all',
    });
    expect((await carol.api('GET', W('/bootstrap'))).body.limits).toEqual({ maxFileSizeMb: 100 });
    expect(
      (await carol.api('PATCH', '/me/preferences', { notifyShowPreview: false })).body,
    ).toEqual({ notifySound: true, notifyShowPreview: false });
    await carol.api('PATCH', '/me/preferences', { notifyShowPreview: true });
    await carol.api('PATCH', W('/me/notifications'), { notifyDefault: 'mentions', keywords: [] });
    expect((await dan.api('GET', `/workspaces/${uuidv7()}/me/notifications`)).status).toBe(404);
  });

  it('NOTI-04 연결이 없으면 Web Push로 보내고(미리보기 100자), 구독이 사라졌으면(gone) 지운다', async () => {
    await subscribe(erin);
    const dm = await dmWith(alice, erin);
    h.push.sent.length = 0;
    await post(alice, dm, '가'.repeat(150));
    await waitForJobs(h);
    const [p] = pushTo(erin.userId);
    expect(p!.payload).toMatchObject({
      v: 1,
      kind: 'dm',
      channelId: dm,
      senderId: alice.userId,
      sound: true,
    });
    expect([...p!.payload.body!]).toHaveLength(100);
    h.push.goneEndpoints.add(`https://push.example/${erin.userId}/a`);
    await post(alice, dm, '두 번째');
    await waitForJobs(h);
    const { rows } = await h.conn.pool.query(
      'SELECT 1 FROM push_subscriptions WHERE user_id = $1',
      [erin.userId],
    );
    expect(rows).toHaveLength(0);
  });

  it('NOTI-04 연결 중이면 알림 권한이 있는 한 곳(데스크톱 > 웹)에만 ephemeral notification, 그 대화방을 보고 있으면 보내지 않는다', async () => {
    const dm = await dmWith(alice, dan);
    const cursor = { [wid]: (await dan.api('GET', W('/bootstrap'))).body.eventSeq };
    const dan2 = await login(h, 'dan');
    const [web, desk] = await Promise.all([connectWs(h, dan, cursor), connectWs(h, dan2, cursor)]);
    web.ws.send(
      JSON.stringify({
        t: 'focus',
        state: 'active',
        wid,
        channelId: null,
        clientType: 'web',
        notifyPermission: 'granted',
      }),
    );
    desk.ws.send(
      JSON.stringify({
        t: 'focus',
        state: 'idle',
        wid,
        channelId: null,
        clientType: 'desktop',
        notifyPermission: 'granted',
      }),
    );
    await sleep(200);
    h.push.sent.length = 0;
    const m = (await post(alice, dm, '데스크톱으로')).body;
    const n = await desk.waitFor((f) => f.t === 'ephemeral' && f.type === 'notification', 5_000);
    expect(n.data).toMatchObject({ messageId: m.id, kind: 'dm', body: '데스크톱으로', wid });
    await sleep(300);
    expect(web.frames.some((f) => f.type === 'notification')).toBe(false);
    expect(pushTo(dan.userId)).toEqual([]);
    // 그 대화방을 보고 있으면(포커스) 아무 데도 보내지 않는다
    web.ws.send(
      JSON.stringify({
        t: 'focus',
        state: 'active',
        wid,
        channelId: dm,
        clientType: 'web',
        notifyPermission: 'granted',
      }),
    );
    await sleep(200);
    await post(alice, dm, '보고 있음');
    await waitForJobs(h);
    await sleep(300);
    expect(desk.frames.filter((f) => f.type === 'notification')).toHaveLength(1);
    web.close();
    desk.close();
  });

  it('NOTI-03 대화방별 설정: 음소거·none이면 멘션이어도 푸시하지 않고, all이면 모든 새 메시지, 키워드는 keyword로 알린다', async () => {
    const c = await channel(alice, 'm3-notify', 'public', [carol]);
    await subscribe(carol, 'k');
    const mention = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'mention', attrs: { kind: 'user', userId: carol.userId } }],
        },
      ],
    };
    h.push.sent.length = 0;
    await carol.api('PATCH', W(`/channels/${c.id}/me`), { muted: true });
    await post(alice, c.id, mention);
    await waitForJobs(h);
    expect(pushTo(carol.userId)).toEqual([]);
    await carol.api('PATCH', W(`/channels/${c.id}/me`), { muted: false, notify: 'none' });
    await post(alice, c.id, mention);
    await waitForJobs(h);
    expect(pushTo(carol.userId)).toEqual([]);
    await carol.api('PATCH', W(`/channels/${c.id}/me`), { notify: 'all' });
    await post(alice, c.id, '그냥 메시지');
    await waitForJobs(h);
    expect(pushTo(carol.userId).map((p) => p.payload.kind)).toEqual(['message']);
    await carol.api('PATCH', W(`/channels/${c.id}/me`), { notify: 'default' });
    await carol.api('PATCH', W('/me/notifications'), { keywords: ['선적'] });
    await post(alice, c.id, '오늘 선적 완료');
    await waitForJobs(h);
    expect(pushTo(carol.userId).map((p) => p.payload.kind)).toEqual(['message', 'keyword']);
    await carol.api('PATCH', W('/me/notifications'), { keywords: [] });
  });

  it('NOTI-04 미리보기 숨기기를 켜면 Web Push 본문은 받는 사람 로케일의 일반 문구 (원문 없음)', async () => {
    await carol.api('PATCH', '/me/preferences', { notifyShowPreview: false });
    const dm = await dmWith(alice, carol);
    h.push.sent.length = 0;
    await post(alice, dm, '숨길 본문');
    await waitForJobs(h);
    expect(pushTo(carol.userId)[0]!.payload.body).toBe('새 메시지를 보냈습니다');
    await carol.api('PATCH', '/me/preferences', { notifyShowPreview: true });
  });

  it('NOTI-05 방해금지 중에는 푸시하지 않고(뱃지는 쌓임), 시작·끝을 user.updated(dndUntil)로 알린다', async () => {
    const dm = await dmWith(alice, carol);
    const since = await eventSeq();
    const until = new Date(Date.now() + 3600_000).toISOString();
    const r = await carol.api('PUT', '/me/dnd', { until });
    expect(r.body).toMatchObject({ manualUntil: until, activeUntil: until });
    const ev = (await eventsSince(since, 'user.updated')).find(
      (e) => e.payload.user.id === carol.userId,
    );
    expect(ev!.payload.user.dndUntil).toBe(until);
    h.push.sent.length = 0;
    await post(alice, dm, '방해금지 중');
    await waitForJobs(h);
    expect(pushTo(carol.userId)).toEqual([]);
    expect(
      (await carol.api('GET', W('/bootstrap'))).body.channels.find(
        (c: { id: string }) => c.id === dm,
      ).mentionCount,
    ).toBeGreaterThan(0);
    const off = await carol.api('DELETE', '/me/dnd');
    expect(off.body.activeUntil).toBeNull();
    expect(
      (await carol.api('PUT', '/me/dnd', { until: new Date(Date.now() - 1000).toISOString() }))
        .status,
    ).toBe(400);
  });

  it('NOTI-05 스케줄은 내 시간대 기준으로 지금 방해금지인지 계산한다', async () => {
    const s = await login(h, 'noah');
    await s.api('PATCH', '/me', { timezone: 'UTC' });
    const now = new Date();
    const hh = String(now.getUTCHours()).padStart(2, '0');
    const nextH = String((now.getUTCHours() + 1) % 24).padStart(2, '0');
    const day = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][now.getUTCDay()]!;
    const r = (
      await s.api('PUT', '/me/dnd/schedule', { schedule: { [day]: [`${hh}:00`, `${nextH}:00`] } })
    ).body;
    expect(r.schedule).toEqual({ [day]: [`${hh}:00`, `${nextH}:00`] });
    expect(r.activeUntil).not.toBeNull();
    expect((await s.api('PUT', '/me/dnd/schedule', { schedule: null })).body).toMatchObject({
      schedule: null,
      activeUntil: null,
    });
    expect(
      (await s.api('PUT', '/me/dnd/schedule', { schedule: { mon: ['25:00', '01:00'] } })).status,
    ).toBe(400);
  });

  it('NOTI-06 DM·멘션을 받고 15분 뒤에도 안 읽었으면 이메일(수신 거부 링크 포함), 읽었으면 보내지 않고, 1시간에 1통', async () => {
    const s = await login(h, 'olivia');
    const dm = await dmWith(alice, s);
    const m = (await post(alice, dm, '메일로 알려줘')).body;
    await waitForJobs(h);
    const job = await h.conn.pool.query(
      `SELECT id, run_at FROM jobs WHERE kind = 'notify.email' AND payload->>'userId' = $1`,
      [s.userId],
    );
    expect(job.rows).toHaveLength(1);
    expect(new Date(job.rows[0].run_at).getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    // 15분이 지난 것으로 만든다
    await h.conn.pool.query(
      `UPDATE mention_inbox SET created_at = now() - interval '16 minutes' WHERE message_id = $1`,
      [m.id],
    );
    await h.conn.pool.query(`UPDATE jobs SET run_at = now() WHERE id = $1`, [job.rows[0].id]);
    await h.conn.redis.lpush('jobs:wake', '1');
    await waitForJobs(h);
    const mail = h.mail.sent.filter((x) => x.to === 'olivia@sae-a.test');
    expect(mail).toHaveLength(1);
    expect(mail[0]!.text).toContain('메일로 알려줘');
    const token = unsubscribeToken(h.config.WEAVE_EMAIL_UNSUBSCRIBE_SECRET, s.userId, wid);
    expect(mail[0]!.text).toContain(`/unsubscribe/${token}`);
    // 1시간 안의 다음 알림은 다음 시각으로 다시 예약된다
    const m2 = (await post(alice, dm, '두 번째')).body;
    await waitForJobs(h);
    await h.conn.pool.query(
      `UPDATE mention_inbox SET created_at = now() - interval '16 minutes' WHERE message_id = $1`,
      [m2.id],
    );
    await h.conn.pool.query(
      `UPDATE jobs SET run_at = now() WHERE kind = 'notify.email' AND payload->>'userId' = $1`,
      [s.userId],
    );
    await h.conn.redis.lpush('jobs:wake', '1');
    await waitForJobs(h);
    expect(h.mail.sent.filter((x) => x.to === 'olivia@sae-a.test')).toHaveLength(1);
    const later = await h.conn.pool.query(
      `SELECT run_at FROM jobs WHERE kind = 'notify.email' AND payload->>'userId' = $1`,
      [s.userId],
    );
    expect(new Date(later.rows[0].run_at).getTime() - Date.now()).toBeGreaterThan(50 * 60_000);
    // 수신 거부 (로그인 없이)
    const un = await h.app
      .getHttpAdapter()
      .getInstance()
      .inject({ method: 'POST', url: '/api/v1/email/unsubscribe', payload: { token } });
    expect(un.statusCode).toBe(200);
    expect(JSON.parse(un.body)).toMatchObject({ emailNotify: false, workspace: { id: wid } });
    expect((await s.api('GET', W('/me/notifications'))).body.emailNotify).toBe(false);
    const forged = await h.app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: 'POST',
        url: '/api/v1/email/unsubscribe',
        payload: { token: `${token.slice(0, -4)}AAAA` },
      });
    expect(forged.statusCode).toBe(404);
  });

  it('NOTI-06 15분 안에 읽었으면 이메일을 보내지 않는다', async () => {
    const s = await login(h, 'paul');
    const dm = await dmWith(alice, s);
    const m = (await post(alice, dm, '읽을 메시지')).body;
    await waitForJobs(h);
    await s.api('POST', W(`/channels/${dm}/read`), { seq: m.seq });
    await h.conn.pool.query(
      `UPDATE jobs SET run_at = now() WHERE kind = 'notify.email' AND payload->>'userId' = $1`,
      [s.userId],
    );
    await h.conn.redis.lpush('jobs:wake', '1');
    await waitForJobs(h);
    expect(h.mail.sent.filter((x) => x.to === 'paul@sae-a.test')).toHaveLength(0);
  });

  it('NOTI-04 Web Push 구독: VAPID 키 조회, 같은 endpoint는 갱신, 사용자당 20개, 해제, https만', async () => {
    const s = await login(h, 'quinn');
    expect((await s.api('GET', '/push/vapid-public-key')).body.publicKey).toBe(
      h.config.WEAVE_PUSH_VAPID_PUBLIC_KEY,
    );
    for (let i = 0; i < 22; i++) {
      await h.conn.redis.del(`rl:push-subscribe:${s.userId}`); // 구독 한도(시간당 20번)는 따로 본다
      await subscribe(s, `d${i}`);
    }
    await subscribe(s, 'd21');
    const { rows } = await h.conn.pool.query(
      'SELECT endpoint FROM push_subscriptions WHERE user_id = $1',
      [s.userId],
    );
    expect(rows).toHaveLength(20);
    expect(rows.map((r) => r.endpoint)).not.toContain(`https://push.example/${s.userId}/d0`);
    expect(
      (
        await s.api('DELETE', '/me/push-subscriptions', {
          endpoint: `https://push.example/${s.userId}/d5`,
        })
      ).status,
    ).toBe(204);
    expect(
      (
        await s.api('POST', '/me/push-subscriptions', {
          endpoint: 'http://push.example/x',
          keys: { p256dh: 'a', auth: 'b' },
        })
      ).status,
    ).toBe(400);
  });
});
