import 'reflect-metadata';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import sharp from 'sharp';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { doc, login, startHarness, type Harness, type Res, type Session } from './harness.js';

/*
 * ADM-03 "모든 API에서 워크스페이스 멤버십과 대화방 접근 권한을 서버가 검사한다"
 *
 * 1) 실행 중인 Fastify 인스턴스(printRoutes)와 Nest 컨트롤러 메타데이터에서 모든 경로를 뽑는다. 두 목록이 같아야 한다.
 * 2) 모든 경로는 아래 ROUTES 표에 분류돼 있어야 한다. 새 경로를 추가하고 분류하지 않으면 이 테스트가 실패한다.
 *    - public: 로그인 없이 쓰는 경로 (이유를 적는다)
 *    - self: 사용자 단위(/me, 인증, 티켓, /sync, 워크스페이스 목록 등). 워크스페이스 경로가 아니라 이유를 적고, 필요한 곳은 따로 검사한다
 *    - workspace: /workspaces/:wid/… 대화방 리소스가 없는 경로 → 비멤버·비활성 멤버 404
 *    - conversation: 대화방·메시지·파일·스레드 ID가 있는 경로 → 위 + 대화방 비멤버·나간 멤버·다른 워크스페이스 ID 404
 * 3) 모든 거절 응답에 비밀 문자열(비공개 채널 이름, 메시지 본문, 파일 이름)이 없어야 한다.
 * 4) 대조군: 같은 요청을 정당한 멤버(alice)가 보내면 404가 아니다 (URL·본문이 틀려서 404가 난 것이 아님을 보인다).
 *
 * 403: 04 §6.1은 "존재가 이미 보이는 리소스"(관리 API, 참여 안 한 공개 채널 쓰기)만 403을 허용한다. 이 테스트의 대상은
 * 비공개 채널이고 비멤버는 워크스페이스 밖이므로 403을 허용하는 경로가 없다(공개 채널 403은 policy.test.ts·adm.test.ts).
 */

let h: Harness;
let alice: Session; // weave-dev 소유자, 비공개 채널 멤버 (대조군)
let bob: Session; // 관리자, 비공개 채널 멤버
let carol: Session; // weave-dev 멤버, 비공개 채널에는 없음 (S)
let dave: Session; // 비공개 채널에 있다가 나감 (L)
let kate: Session; // 비공개 채널 멤버였다가 워크스페이스에서 비활성화됨 (D)
let mia: Session; // weave-dev 비멤버, sae-a 멤버 (O, 다른 워크스페이스 ID 교차 X)
let wid: string; // weave-dev
let saeA: string;
let erinId: string;

const API = '/api/v1';
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT';

interface Fx {
  tag: string;
  secret: string;
  channelName: string;
  cid: string; // 비공개 채널 P
  pub: string; // 공개 채널 (alice만, join 대조군)
  rootId: string; // P의 루트 메시지
  replyId: string;
  fileId: string; // P 메시지에 붙은 파일
  fileName: string;
  pendingFileId: string; // alice가 올렸지만 완료하지 않은 파일
  linkId: string; // 초대 링크
}

const clearLimits = async () => {
  const keys = await h.conn.redis.keys('rl:*');
  if (keys.length) await h.conn.redis.del(...keys);
};

const tiny = () =>
  sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 0, g: 119, b: 200 } } })
    .png()
    .toBuffer();

async function putToStorage(
  upload: { url: string; headers: Record<string, string> },
  body: Buffer,
) {
  const r = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body });
  if (!r.ok) throw new Error(`put ${r.status}`);
}

async function uploadFile(s: Session, name: string, complete: boolean) {
  const body = await tiny();
  const prep = await s.api('POST', `/workspaces/${wid}/files`, {
    name,
    size: body.length,
    mime: 'image/png',
  });
  if (prep.status !== 201) throw new Error(`prepare ${prep.status} ${JSON.stringify(prep.body)}`);
  await putToStorage(prep.body.upload, body);
  if (!complete) return prep.body.file.id as string;
  const done = await s.api('POST', `/workspaces/${wid}/files/${prep.body.file.id}/complete`);
  if (done.status !== 200) throw new Error(`complete ${done.status}`);
  return done.body.id as string;
}

const ok = (r: Res, what: string) => {
  if (r.status >= 300) throw new Error(`${what} ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};

/** 비공개 채널 하나와 그 안의 메시지·답글·리액션·첨부·임시 저장, 초대 링크 */
async function makeFixture(members: string[]): Promise<Fx> {
  await clearLimits();
  const tag = Math.random().toString(36).slice(2, 10);
  const secret = `ADM03SECRET${tag}`;
  const W = (p: string) => `/workspaces/${wid}${p}`;
  const channelName = `adm03-private-${tag}`;
  const cid = ok(
    await alice.api('POST', W('/channels'), {
      name: channelName,
      type: 'private',
      memberIds: members,
    }),
    'channel',
  ).id;
  const pub = ok(
    await alice.api('POST', W('/channels'), { name: `adm03-pub-${tag}`, type: 'public' }),
    'pub',
  ).id;
  const rootId = ok(
    await alice.api('POST', W(`/channels/${cid}/messages`), {
      clientMsgId: uuidv7(),
      contentJson: doc(`${secret} 루트`),
    }),
    'root',
  ).id;
  const replyId = ok(
    await alice.api('POST', W(`/channels/${cid}/messages`), {
      clientMsgId: uuidv7(),
      contentJson: doc(`${secret} 답글`),
      threadRootId: rootId,
    }),
    'reply',
  ).id;
  ok(await alice.api('PUT', W(`/messages/${rootId}/reactions/eyes`)), 'reaction');
  const fileName = `${secret}-file.png`;
  const fileId = await uploadFile(alice, fileName, true);
  await clearLimits();
  ok(
    await alice.api('POST', W(`/channels/${cid}/messages`), {
      clientMsgId: uuidv7(),
      contentJson: doc(`${secret} 첨부`),
      fileIds: [fileId],
    }),
    'attach',
  );
  const pendingFileId = await uploadFile(alice, `${secret}-pending.png`, false);
  ok(
    await alice.api('PUT', W(`/channels/${cid}/draft`), { contentJson: doc(`${secret} 임시`) }),
    'draft',
  );
  ok(await alice.api('PUT', W(`/threads/${rootId}/follow`)), 'follow');
  const linkId = ok(
    await alice.api('POST', W('/invite-links'), { expiresIn: '7d', maxUses: null }),
    'link',
  ).id;
  return {
    tag,
    secret,
    channelName,
    cid,
    pub,
    rootId,
    replyId,
    fileId,
    fileName,
    pendingFileId,
    linkId,
  };
}

// ─────────────────────────────── 경로 분류표
type Kind = 'public' | 'self' | 'workspace' | 'conversation';
interface Req {
  url: string;
  body?: unknown;
}
interface RouteSpec {
  kind: Kind;
  /** public·self는 왜 워크스페이스·대화방 검사 대상이 아닌지 */
  why?: string;
  /** 경로 변수 외에 붙일 쿼리 (예: ?q=) */
  query?: (f: Fx) => string;
  body?: (f: Fx) => unknown;
  /** 경로 변수 덮어쓰기 (예: :fid → 완료 전 파일) */
  params?: (f: Fx) => Record<string, string>;
  /**
   * 대화방 비멤버(S·L)에게 404 대신 200 + 비밀 없음을 기대하는 목록·검색 경로.
   * workspace 경로에 붙이면 S·L이 이 경로로 비공개 채널 내용을 못 보는지도 확인한다
   */
  listProbe?: boolean;
  /** 대조군: 정당한 멤버가 보냈을 때 허용하는 상태 (기본 2xx) */
  controlOk?: number[];
  /** 대조군 요청을 직접 만든다 (예: 공개 채널 join은 carol) */
  control?: (f: Fx) => Promise<Res>;
  /** 404 대신 이 모양으로 숨긴다 ('empty-urls': 200 + urls에 그 파일 없음) */
  hiddenAs?: 'empty-urls';
  /** 대조군이 상태를 바꾸면 새 fixture에서 실행 */
  destructive?: boolean;
}

const q = (s: string) => `?q=${encodeURIComponent(s)}`;

const ROUTES: Record<string, RouteSpec> = {
  // ── public (로그인 불필요)
  'GET /health': { kind: 'public', why: '헬스체크. 상태만 돌려주고 테넌트 데이터가 없다' },
  'GET /health/ready': {
    kind: 'public',
    why: 'readiness(09 §3). 의존성 up/down만 돌려주고 테넌트 데이터가 없다',
  },
  'GET /metrics': {
    kind: 'public',
    why: 'Prometheus(09 §5). 세션이 아니라 WEAVE_METRICS_TOKEN Bearer로만 열리고 아니면 404 — ops.test.ts',
  },
  'POST /auth/login': { kind: 'public', why: '로그인 (IP당 분당 30)' },
  'POST /auth/refresh': { kind: 'public', why: 'Refresh 쿠키로만 인증 (CSRF Origin 검사)' },
  'GET /avatars/:uid/:version/:file': {
    kind: 'public',
    why: 'HMAC 서명 URL(uid·버전·크기·만료). 서명 없으면 거절 — 아래 "서명 URL" 테스트',
  },
  'GET /workspace-icons/:wid/:version/:file': {
    kind: 'public',
    why: 'HMAC 서명 URL. 서명 없으면 거절 — 아래 "서명 URL" 테스트',
  },
  'POST /email/unsubscribe': {
    kind: 'public',
    why: 'HMAC 토큰 {uid}.{wid}.{sig}, 위조·비멤버는 404 (m3.test.ts NOTI-06)',
  },
  // ── self (사용자 단위, /workspaces/:wid 밖)
  'POST /auth/logout': { kind: 'self', why: '현재 세션만' },
  'GET /me/sessions': { kind: 'self', why: '내 세션만 (AUTH-05)' },
  'DELETE /me/sessions/:id': { kind: 'self', why: '내 세션만, 남의 세션 ID는 404 (auth.test.ts)' },
  'POST /me/sessions/revoke-others': { kind: 'self', why: '내 세션만' },
  'POST /realtime/ticket': {
    kind: 'self',
    why: '티켓은 사용자 단위, 구독 범위는 Gateway가 멤버십으로 정한다',
  },
  'GET /me': { kind: 'self', why: '내 프로필' },
  'PATCH /me': { kind: 'self', why: '내 프로필' },
  'PUT /me/status': { kind: 'self', why: '내 상태 메시지' },
  'DELETE /me/status': { kind: 'self', why: '내 상태 메시지' },
  'PUT /me/presence': { kind: 'self', why: '내 프레즌스' },
  'POST /me/avatar': { kind: 'self', why: '내 아바타' },
  'POST /me/avatar/complete': { kind: 'self', why: '내 업로드 ID만 (남의 것 404)' },
  'DELETE /me/avatar': { kind: 'self', why: '내 아바타' },
  'GET /me/preferences': { kind: 'self', why: '사용자 단위 설정' },
  'PATCH /me/preferences': { kind: 'self', why: '사용자 단위 설정' },
  'GET /me/dnd': { kind: 'self', why: '내 방해금지' },
  'PUT /me/dnd': { kind: 'self', why: '내 방해금지' },
  'DELETE /me/dnd': { kind: 'self', why: '내 방해금지' },
  'PUT /me/dnd/schedule': { kind: 'self', why: '내 방해금지' },
  'GET /push/vapid-public-key': { kind: 'self', why: '서버 공개 키 (비밀 아님)' },
  'POST /me/push-subscriptions': { kind: 'self', why: '현재 세션의 구독' },
  'DELETE /me/push-subscriptions': { kind: 'self', why: '내 구독만' },
  'GET /workspaces': {
    kind: 'self',
    why: '내 워크스페이스 목록 — 아래 "워크스페이스 목록" 테스트로 비멤버·비활성 제외 확인',
  },
  'POST /workspaces': { kind: 'self', why: '새 워크스페이스 생성 (만든 사람이 소유자)' },
  'GET /workspaces/by-slug/:slug': {
    kind: 'self',
    why: 'slug → ID. 활성 멤버가 아니면 404 — 아래 "by-slug" 테스트',
  },
  'GET /invites/:token': {
    kind: 'self',
    why: '초대 토큰 자체가 권한(능력 URL). 없는 토큰 404, 무효 410 (m2.test.ts WS-03)',
  },
  'POST /invites/:token/accept': { kind: 'self', why: '초대 토큰 자체가 권한 (m2.test.ts WS-03)' },
  'GET /sync': {
    kind: 'self',
    why: '여러 워크스페이스를 한 번에. 활성 멤버인 곳만 답하고 대화방 이벤트는 멤버만 — 아래 "/sync" 테스트',
  },

  // ── workspace (/workspaces/:wid/…, 대화방 리소스 없음)
  'GET /workspaces/:wid': { kind: 'workspace' },
  'PATCH /workspaces/:wid': { kind: 'workspace', body: () => ({ name: '세아위브 개발팀' }) },
  'GET /workspaces/:wid/members': { kind: 'workspace' },
  'PATCH /workspaces/:wid/members/:uid': {
    kind: 'workspace',
    params: () => ({ uid: erinId }),
    body: () => ({ role: 'member' }),
  },
  'POST /workspaces/:wid/transfer-ownership': {
    kind: 'workspace',
    body: () => ({ userId: bob.userId, password: 'wrong-password-0000' }),
    controlOk: [403], // 소유자 + 틀린 비밀번호 → PASSWORD_CONFIRMATION_FAILED (멤버이므로 404가 아님)
  },
  'POST /workspaces/:wid/leave': {
    kind: 'workspace',
    controlOk: [409], // 소유자는 OWNER_MUST_TRANSFER
  },
  'POST /workspaces/:wid/icon': {
    kind: 'workspace',
    body: () => ({ size: 100, mime: 'image/png' }),
  },
  'POST /workspaces/:wid/icon/complete': {
    kind: 'workspace',
    body: () => ({ uploadId: uuidv7() }),
    control: async () => {
      const png = await tiny();
      const prep = await alice.api('POST', `/workspaces/${wid}/icon`, {
        size: png.length,
        mime: 'image/png',
      });
      await putToStorage(prep.body.upload, png);
      return alice.api('POST', `/workspaces/${wid}/icon/complete`, {
        uploadId: prep.body.uploadId,
      });
    },
  },
  'DELETE /workspaces/:wid/icon': { kind: 'workspace' },
  'GET /workspaces/:wid/bootstrap': { kind: 'workspace', listProbe: true },
  'POST /workspaces/:wid/invites': {
    kind: 'workspace',
    body: (f) => ({ emails: [`adm03-${f.tag}@sae-a.test`] }),
  },
  'GET /workspaces/:wid/invite-links': { kind: 'workspace' },
  'POST /workspaces/:wid/invite-links': {
    kind: 'workspace',
    body: () => ({ expiresIn: '1d', maxUses: 1 }),
  },
  'DELETE /workspaces/:wid/invite-links/:id': { kind: 'workspace', destructive: true },
  'GET /workspaces/:wid/channels': { kind: 'workspace', listProbe: true },
  'POST /workspaces/:wid/channels': {
    kind: 'workspace',
    body: (f) => ({
      name: `adm03-new-${f.tag}-${Math.random().toString(36).slice(2, 6)}`,
      type: 'public',
    }),
  },
  'POST /workspaces/:wid/conversations/dm': {
    kind: 'workspace',
    body: () => ({ userIds: [bob.userId] }),
  },
  'POST /workspaces/:wid/read-all': { kind: 'workspace', listProbe: true },
  'GET /workspaces/:wid/threads': { kind: 'workspace', listProbe: true },
  'GET /workspaces/:wid/search/messages': {
    kind: 'workspace',
    listProbe: true,
    query: (f) => q(f.secret),
  },
  'GET /workspaces/:wid/search/files': {
    kind: 'workspace',
    listProbe: true,
    query: (f) => q(f.secret),
  },
  'GET /workspaces/:wid/search/channels': {
    kind: 'workspace',
    listProbe: true,
    query: (f) => q(f.channelName),
  },
  'GET /workspaces/:wid/search/people': { kind: 'workspace', query: () => q('김') },
  // 최근 검색어는 내가 입력한 검색어 목록이다 (앞의 검색 테스트에서 carol이 비밀 문자열을 직접 검색했다) → listProbe 아님
  'GET /workspaces/:wid/search/recent': { kind: 'workspace' },
  'DELETE /workspaces/:wid/search/recent': { kind: 'workspace', query: () => q('없는검색어') },
  'GET /workspaces/:wid/quick-switch': {
    kind: 'workspace',
    listProbe: true,
    query: (f) => q(f.channelName),
  },
  'GET /workspaces/:wid/activity': { kind: 'workspace', listProbe: true },
  'POST /workspaces/:wid/activity/read': {
    kind: 'workspace',
    listProbe: true,
    body: () => ({ all: true }),
  },
  'GET /workspaces/:wid/me/notifications': { kind: 'workspace' },
  'PATCH /workspaces/:wid/me/notifications': {
    kind: 'workspace',
    body: () => ({ keywords: [] }),
  },
  'POST /workspaces/:wid/files': {
    kind: 'workspace',
    body: () => ({ name: 'adm03.txt', size: 10, mime: 'text/plain' }),
  },

  // ── conversation (대화방·메시지·파일·스레드 ID)
  'GET /workspaces/:wid/channels/:cid': { kind: 'conversation' },
  'PATCH /workspaces/:wid/channels/:cid': {
    kind: 'conversation',
    body: () => ({ topic: 'adm03 주제' }),
  },
  'POST /workspaces/:wid/channels/:cid/archive': { kind: 'conversation', destructive: true },
  'POST /workspaces/:wid/channels/:cid/unarchive': {
    kind: 'conversation',
    controlOk: [409], // 보관 안 된 채널
  },
  'POST /workspaces/:wid/channels/:cid/make-private': {
    kind: 'conversation',
    controlOk: [409], // 이미 비공개
  },
  'PATCH /workspaces/:wid/channels/:cid/me': {
    kind: 'conversation',
    body: () => ({ muted: true }),
  },
  'POST /workspaces/:wid/channels/:cid/join': {
    kind: 'conversation',
    // 비공개 채널은 누구도 join할 수 없다 → 대조군은 공개 채널에 carol이 참여
    control: (f) => carol.api('POST', `/workspaces/${wid}/channels/${f.pub}/join`),
    destructive: true,
  },
  'GET /workspaces/:wid/channels/:cid/members': { kind: 'conversation' },
  'POST /workspaces/:wid/channels/:cid/members': {
    kind: 'conversation',
    body: () => ({ userIds: [carol.userId] }),
    destructive: true,
  },
  'DELETE /workspaces/:wid/channels/:cid/members/:uid': {
    kind: 'conversation',
    params: () => ({ uid: bob.userId }),
    destructive: true,
  },
  'GET /workspaces/:wid/channels/:cid/messages': { kind: 'conversation' },
  'POST /workspaces/:wid/channels/:cid/messages': {
    kind: 'conversation',
    body: () => ({ clientMsgId: uuidv7(), contentJson: doc('adm03 침입') }),
  },
  'POST /workspaces/:wid/channels/:cid/read': { kind: 'conversation', body: () => ({ seq: 1 }) },
  'POST /workspaces/:wid/channels/:cid/unread': { kind: 'conversation', body: () => ({ seq: 1 }) },
  'GET /workspaces/:wid/channels/:cid/files': { kind: 'conversation' },
  'PUT /workspaces/:wid/channels/:cid/draft': {
    kind: 'conversation',
    body: () => ({ contentJson: doc('adm03 임시') }),
  },
  'DELETE /workspaces/:wid/channels/:cid/draft': { kind: 'conversation' },
  'GET /workspaces/:wid/messages/:mid': { kind: 'conversation' },
  'PATCH /workspaces/:wid/messages/:mid': {
    kind: 'conversation',
    body: () => ({ contentJson: doc('adm03 편집') }),
  },
  'DELETE /workspaces/:wid/messages/:mid': { kind: 'conversation', destructive: true },
  'GET /workspaces/:wid/messages/:mid/replies': { kind: 'conversation' },
  'PUT /workspaces/:wid/messages/:mid/reactions/:emoji': { kind: 'conversation' },
  'DELETE /workspaces/:wid/messages/:mid/reactions/:emoji': { kind: 'conversation' },
  'GET /workspaces/:wid/messages/:mid/reactions/:emoji/users': { kind: 'conversation' },
  'PUT /workspaces/:wid/threads/:rootId/follow': { kind: 'conversation' },
  'DELETE /workspaces/:wid/threads/:rootId/follow': { kind: 'conversation' },
  'POST /workspaces/:wid/threads/:rootId/read': { kind: 'conversation', body: () => ({ seq: 1 }) },
  'GET /workspaces/:wid/files/:fid': { kind: 'conversation' },
  'DELETE /workspaces/:wid/files/:fid': { kind: 'conversation', destructive: true },
  'POST /workspaces/:wid/files/:fid/complete': {
    kind: 'conversation',
    params: (f) => ({ fid: f.pendingFileId }),
    destructive: true,
  },
  'POST /workspaces/:wid/files/urls': {
    kind: 'conversation',
    // 묶음 요청: 볼 수 없는 파일은 결과에서 빠진다 (200 { urls: [] }). 파일이 있는지 알 수 없으므로 404와 같다
    hiddenAs: 'empty-urls',
    body: (f) => ({ items: [{ fileId: f.fileId, variant: 'original' }] }),
  },
};

function fill(template: string, f: Fx, spec: RouteSpec, w: string): Req {
  const p: Record<string, string> = {
    wid: w,
    cid: f.cid,
    mid: f.rootId,
    rootId: f.rootId,
    fid: f.fileId,
    uid: bob.userId,
    id: f.linkId,
    emoji: 'eyes',
    ...(spec.params?.(f) ?? {}),
  };
  const path = template.replace(/:([A-Za-z]+)/g, (_, k: string) => {
    if (!(k in p)) throw new Error(`no fixture value for :${k} in ${template}`);
    return p[k]!;
  });
  return { url: path + (spec.query?.(f) ?? ''), body: spec.body?.(f) };
}

// ─────────────────────────────── 경로 뽑기
const SKIP_METHODS = new Set(['HEAD', 'OPTIONS']);

/** Fastify printRoutes 트리를 "METHOD /전체/경로" 목록으로 */
function parsePrintRoutes(tree: string): string[] {
  const out: string[] = [];
  const stack: string[] = [];
  for (const line of tree.split('\n')) {
    const m = /^([│ ]*)[├└]── (\S+)(?: \(([^)]*)\))?/.exec(line);
    if (!m) continue;
    const depth = m[1]!.length / 4;
    stack.length = depth;
    stack.push(m[2]!);
    if (!m[3]) continue;
    const full = stack.join('');
    for (const method of m[3].split(',').map((s) => s.trim()))
      if (!SKIP_METHODS.has(method)) out.push(`${method} ${full}`);
  }
  return out;
}

const NEST_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'ALL', 'OPTIONS', 'HEAD'];
/** Nest 컨트롤러 메타데이터에서 "METHOD /경로" 목록 */
function nestRoutes(): string[] {
  const container = h.app.get(ModulesContainer, { strict: false });
  const out = new Set<string>();
  const join = (...parts: string[]) =>
    `/${parts
      .flatMap((p) => p.split('/'))
      .filter(Boolean)
      .join('/')}`;
  for (const mod of container.values())
    for (const wrapper of mod.controllers.values()) {
      const cls = wrapper.metatype as (new (...a: unknown[]) => unknown) | undefined;
      if (!cls) continue;
      const bases = [Reflect.getMetadata(PATH_METADATA, cls) ?? ''].flat() as string[];
      for (const name of Object.getOwnPropertyNames(cls.prototype)) {
        const fn = (cls.prototype as Record<string, unknown>)[name];
        if (typeof fn !== 'function') continue;
        const paths = Reflect.getMetadata(PATH_METADATA, fn);
        const method = Reflect.getMetadata(METHOD_METADATA, fn);
        if (paths === undefined || method === undefined) continue;
        for (const b of bases)
          for (const p of [paths].flat() as string[])
            out.add(`${NEST_METHODS[method as number]} ${join('api/v1', b, p)}`);
      }
    }
  return [...out];
}

let routes: string[] = [];
let fx: Fx;

beforeAll(async () => {
  h = await startHarness();
  await h.conn.redis.del('rl:login-ip:127.0.0.1');
  [alice, bob, carol, dave, kate, mia] = await Promise.all([
    login(h, 'alice'),
    login(h, 'bob'),
    login(h, 'carol'),
    login(h, 'dave'),
    login(h, 'kate'),
    login(h, 'mia'),
  ]);
  const list = (await alice.api('GET', '/workspaces')).body as Array<{ id: string; slug: string }>;
  wid = list.find((w) => w.slug === 'weave-dev')!.id;
  saeA = list.find((w) => w.slug === 'sae-a')!.id;
  erinId = (
    await h.conn.pool.query<{ id: string }>("SELECT id FROM users WHERE email = 'erin@sae-a.test'")
  ).rows[0]!.id;
  // 전제: mia는 weave-dev 비멤버, 나머지는 멤버
  const miaWs = ((await mia.api('GET', '/workspaces')).body as Array<{ id: string }>).map(
    (w) => w.id,
  );
  expect(miaWs).not.toContain(wid);
  expect(miaWs).toContain(saeA);
  fx = await makeFixture([bob.userId, dave.userId, kate.userId]);
  // L: dave는 비공개 채널에서 나간다
  expect(
    (await dave.api('DELETE', `/workspaces/${wid}/channels/${fx.cid}/members/${dave.userId}`))
      .status,
  ).toBeLessThan(300);
  // D: kate는 워크스페이스에서 비활성화 (채널 멤버십은 남는다)
  expect(
    (
      await alice.api('PATCH', `/workspaces/${wid}/members/${kate.userId}`, {
        status: 'deactivated',
      })
    ).status,
  ).toBe(200);
  const tree = h.app.getHttpAdapter().getInstance().printRoutes({ commonPrefix: false });
  routes = parsePrintRoutes(tree)
    .map((r) => r.replace(` ${API}`, ' '))
    .sort();
}, 300_000);
afterAll(async () => h?.close());

const leaks = (r: Res, f: Fx, strict: boolean) => {
  const text = JSON.stringify(r.body ?? '');
  const needles = [f.secret, f.channelName, f.fileName];
  if (strict) needles.push(f.cid, f.rootId, f.replyId, f.fileId);
  return needles.filter((n) => text.includes(n));
};

async function call(s: Session, method: string, req: Req) {
  await clearLimits();
  return s.api(method as Method, req.url, req.body);
}

describe('ADM-03 모든 REST 경로 열거', () => {
  it('ADM-03 Fastify에 등록된 경로와 Nest 컨트롤러 경로가 같다 (열거가 빠짐없음)', () => {
    expect(routes.length).toBeGreaterThan(80);
    const nest = nestRoutes()
      .map((r) => r.replace(` ${API}`, ' '))
      .sort();
    expect(routes).toEqual(nest);
  });

  it('ADM-03 모든 경로가 분류표에 있다 — 새 경로를 분류하지 않으면 실패한다', () => {
    const unclassified = routes.filter((r) => !(r in ROUTES));
    const stale = Object.keys(ROUTES).filter((r) => !routes.includes(r));
    expect({ unclassified, stale }).toEqual({ unclassified: [], stale: [] });
    // /workspaces/:wid 아래 경로는 public·self로 빼지 못한다 (워크스페이스 멤버십 검사 필수)
    const wsEscapes = routes.filter(
      (r) => r.includes(' /workspaces/:wid') && ['public', 'self'].includes(ROUTES[r]!.kind),
    );
    expect(wsEscapes).toEqual([]);
    // 대화방·메시지·파일·스레드 ID가 있으면 conversation이어야 한다
    const idEscapes = routes.filter(
      (r) => /:(cid|mid|fid|rootId)\b/.test(r) && ROUTES[r]!.kind !== 'conversation',
    );
    expect(idEscapes).toEqual([]);
    // 허용 목록(public·self)에는 이유가 있어야 한다
    const noReason = routes.filter(
      (r) => ['public', 'self'].includes(ROUTES[r]!.kind) && !ROUTES[r]!.why,
    );
    expect(noReason).toEqual([]);
  });
});

describe('ADM-03 워크스페이스·대화방 경로마다 비멤버는 404', () => {
  const targets = Object.entries(ROUTES).filter(([, s]) =>
    ['workspace', 'conversation'].includes(s.kind),
  );
  for (const [key, spec] of targets) {
    it(`ADM-03 ${key}`, async () => {
      expect(routes, `${key} 경로가 서버에 없다`).toContain(key);
      const [method, template] = key.split(' ') as [string, string];
      const req = fill(template, fx, spec, wid);
      const failures: string[] = [];
      const expect404 = async (who: string, s: Session, r: Req) => {
        const res = await call(s, method, r);
        const hidden =
          res.status === 404 ||
          (spec.hiddenAs === 'empty-urls' &&
            res.status === 200 &&
            !JSON.stringify(res.body.urls).includes(fx.fileId));
        if (!hidden) failures.push(`${who}: ${res.status} ${JSON.stringify(res.body)}`);
        const l = leaks(res, fx, false);
        if (l.length) failures.push(`${who}: 응답에 비밀 ${l.join(',')}`);
      };
      const expectNoLeak = async (who: string, s: Session, r: Req) => {
        const res = await call(s, method, r);
        if (res.status === 404 || res.status >= 500)
          failures.push(`${who}: ${res.status} (목록은 200이어야 함)`);
        const l = leaks(res, fx, true);
        if (l.length) failures.push(`${who}: 응답에 비공개 채널 ${l.join(',')}`);
      };
      // 워크스페이스 비멤버 · 비활성화된 멤버
      await expect404('워크스페이스 비멤버(mia)', mia, req);
      await expect404('비활성화된 멤버(kate)', kate, req);
      if (spec.kind === 'conversation') {
        await expect404('대화방 비멤버(carol)', carol, req);
        await expect404('대화방에서 나간 멤버(dave)', dave, req);
        // 다른 워크스페이스 경로로 이 워크스페이스의 리소스 ID를 넣어도 찾지 못한다 (workspaceId 조건)
        await expect404('다른 워크스페이스 경로(mia@sae-a)', mia, fill(template, fx, spec, saeA));
      } else if (spec.listProbe) {
        await expectNoLeak('대화방 비멤버(carol)', carol, req);
        await expectNoLeak('대화방에서 나간 멤버(dave)', dave, req);
      }
      // 대조군: 정당한 멤버
      const f = spec.destructive ? await makeFixture([bob.userId]) : fx;
      await clearLimits();
      const ctl = spec.control
        ? await spec.control(f)
        : await alice.api(method as Method, fill(template, f, spec, wid).url, spec.body?.(f));
      const allowed = spec.controlOk ?? [];
      if (!(ctl.status < 300 || allowed.includes(ctl.status)))
        failures.push(`대조군(alice): ${ctl.status} ${JSON.stringify(ctl.body)}`);
      if (spec.hiddenAs === 'empty-urls' && !JSON.stringify(ctl.body).includes(f.fileId))
        failures.push('대조군(alice): 서명 URL을 받지 못함');
      expect(failures).toEqual([]);
    });
  }
});

describe('ADM-03 허용 목록(self·public) 경로의 범위 확인', () => {
  it('ADM-03 GET /workspaces: 비멤버·비활성화된 멤버의 목록에 그 워크스페이스가 없다', async () => {
    const ids = async (s: Session) =>
      ((await s.api('GET', '/workspaces')).body as Array<{ id: string }>).map((w) => w.id);
    expect(await ids(mia)).not.toContain(wid);
    expect(await ids(kate)).not.toContain(wid);
    expect(await ids(alice)).toContain(wid);
  });

  it('ADM-03 GET /workspaces/by-slug/:slug: 비멤버·비활성화된 멤버는 404', async () => {
    expect((await mia.api('GET', '/workspaces/by-slug/weave-dev')).status).toBe(404);
    expect((await kate.api('GET', '/workspaces/by-slug/weave-dev')).status).toBe(404);
    expect((await alice.api('GET', '/workspaces/by-slug/weave-dev')).status).toBe(200);
  });

  it('ADM-03 GET /sync: 비멤버·비활성화된 멤버에게는 그 워크스페이스를 답하지 않고, 대화방 비멤버·나간 멤버에게는 비공개 채널 이벤트를 주지 않는다', async () => {
    // 비공개 채널에 새 이벤트를 만든다
    await clearLimits();
    const before = Number(
      (
        await h.conn.pool.query(
          'SELECT last_seq FROM workspace_event_counters WHERE workspace_id = $1',
          [wid],
        )
      ).rows[0].last_seq,
    );
    await alice.api('POST', `/workspaces/${wid}/channels/${fx.cid}/messages`, {
      clientMsgId: uuidv7(),
      contentJson: doc(`${fx.secret} sync`),
    });
    const sync = async (s: Session) => {
      await clearLimits();
      const r = await s.api('GET', `/sync?cursors=${wid}:${before}`);
      expect(r.status).toBe(200);
      return r.body as { workspaces: Array<{ wid: string; events: unknown[] }> };
    };
    for (const s of [mia, kate]) {
      const body = await sync(s);
      expect(body.workspaces.map((w) => w.wid)).not.toContain(wid);
      expect(JSON.stringify(body)).not.toContain(fx.secret);
    }
    for (const s of [carol, dave]) {
      const body = await sync(s);
      const mine = body.workspaces.find((w) => w.wid === wid)!;
      expect(mine).toBeDefined();
      expect(JSON.stringify(mine.events)).not.toContain(fx.secret);
      expect(JSON.stringify(mine.events)).not.toContain(fx.cid);
    }
    // 대조군: 멤버(bob)는 받는다
    const b = (await sync(bob)).workspaces.find((w) => w.wid === wid)!;
    expect(JSON.stringify(b.events)).toContain(`${fx.secret} sync`);
  });

  it('ADM-03 서명 URL(아바타·워크스페이스 아이콘)은 서명이 없거나 틀리면 이미지를 주지 않는다', async () => {
    const inject = (url: string) =>
      h.app
        .getHttpAdapter()
        .getInstance()
        .inject({ url: API + url });
    for (const url of [
      `/avatars/${alice.userId}/1/72.webp`,
      `/avatars/${alice.userId}/1/72.webp?exp=9999999999999&sig=AAAA`,
      `/workspace-icons/${wid}/1/72.webp`,
      `/workspace-icons/${wid}/1/72.webp?exp=9999999999999&sig=AAAA`,
    ]) {
      const r = await inject(url);
      expect([400, 403, 404], url).toContain(r.statusCode);
    }
  });
});

describe('ADM-03 본문에 담긴 다른 대화방 ID로 우회할 수 없다', () => {
  it('ADM-03 내 채널에 보내면서 비공개 채널의 루트(threadRootId)·남의 파일(fileIds)을 넣어도 붙지 않고 내용이 새지 않는다', async () => {
    await clearLimits();
    const mine = await carol.api('POST', `/workspaces/${wid}/channels`, {
      name: `adm03-carol-${fx.tag}`,
      type: 'public',
    });
    expect(mine.status).toBe(201);
    const cid = mine.body.id as string;
    const send = (extra: Record<string, unknown>) =>
      carol.api('POST', `/workspaces/${wid}/channels/${cid}/messages`, {
        clientMsgId: uuidv7(),
        contentJson: doc('우회 시도'),
        ...extra,
      });
    const asReply = await send({ threadRootId: fx.rootId });
    expect(asReply.status).toBeGreaterThanOrEqual(400);
    expect(leaks(asReply, fx, false)).toEqual([]);
    const withFile = await send({ fileIds: [fx.fileId] });
    expect(withFile.status).toBeGreaterThanOrEqual(400);
    expect(leaks(withFile, fx, false)).toEqual([]);
    const draft = await carol.api('PUT', `/workspaces/${wid}/channels/${cid}/draft`, {
      threadRootId: fx.rootId,
      contentJson: doc('우회 임시'),
    });
    expect(draft.status).toBeGreaterThanOrEqual(400);
    expect(leaks(draft, fx, false)).toEqual([]);
  });
});

describe('ADM-03 CH-06 읽기 전용 DM의 403은 DM 멤버에게만 (존재가 보이는 리소스)', () => {
  it('ADM-03 CH-06 상대가 비활성화된 1:1 DM: 멤버는 읽기 200·쓰기 403 CONVERSATION_READ_ONLY, 비멤버·워크스페이스 밖은 404이고 읽기 전용 이유를 알 수 없다', async () => {
    await clearLimits();
    const jack = await login(h, 'jack');
    const dm = (
      await alice.api('POST', `/workspaces/${wid}/conversations/dm`, {
        userIds: [jack.userId],
      })
    ).body.id as string;
    const m = await alice.api('POST', `/workspaces/${wid}/channels/${dm}/messages`, {
      clientMsgId: uuidv7(),
      contentJson: doc('읽기 전용 전 메시지'),
    });
    expect(m.status).toBe(201);
    expect(
      (
        await alice.api('PATCH', `/workspaces/${wid}/members/${jack.userId}`, {
          status: 'deactivated',
        })
      ).status,
    ).toBe(200);
    try {
      const write = (s: Session, w = wid) =>
        s.api('POST', `/workspaces/${w}/channels/${dm}/messages`, {
          clientMsgId: uuidv7(),
          contentJson: doc('읽기 전용 뒤'),
        });
      const react = (s: Session) =>
        s.api('PUT', `/workspaces/${wid}/messages/${m.body.id}/reactions/eyes`);
      // 멤버: 읽기 가능, 쓰기는 403 (대화방이 이미 보이므로 404가 아니다, 04 §6.1)
      await clearLimits();
      expect((await alice.api('GET', `/workspaces/${wid}/channels/${dm}/messages`)).status).toBe(
        200,
      );
      const own = await write(alice);
      expect(own.status).toBe(403);
      expect(own.body.error.code).toBe('CONVERSATION_READ_ONLY');
      expect((await react(alice)).status).toBe(403);
      // 비멤버: 권한 검사가 읽기 전용 검사보다 먼저 → 404, 이유 없음
      for (const [who, s] of [
        ['carol', carol],
        ['mia', mia],
        ['kate', kate],
      ] as const) {
        await clearLimits();
        for (const r of [
          await write(s),
          await react(s),
          await s.api('GET', `/workspaces/${wid}/channels/${dm}`),
        ]) {
          expect(r.status, who).toBe(404);
          expect(JSON.stringify(r.body), who).not.toContain('READ_ONLY');
          expect(JSON.stringify(r.body), who).not.toContain('deactivated');
        }
      }
      // 다른 워크스페이스 경로로 넣어도 404
      expect((await write(mia, saeA)).status).toBe(404);
    } finally {
      await alice.api('PATCH', `/workspaces/${wid}/members/${jack.userId}`, { status: 'active' });
    }
  });
});
