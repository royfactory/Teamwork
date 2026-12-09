// ADM 단계(WS-05, WS-06, ADM-01~04) E2E 공용 준비 함수.
// 격리 규칙: 시드의 기본 워크스페이스(sae-a)·계정은 비활성화·소유권 이전·slug 변경 대상으로 쓰지 않는다.
// 그런 동작은 테스트마다 새로 만든 워크스페이스에서만 한다.
import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { apiLogin, composer, expect, newContext, rail, sidebar, sql, type Api } from './helpers';

let n = 0;
export const tag = () => `${Date.now().toString(36)}${(n++).toString(36)}`;

export interface TestWorkspace {
  id: string;
  slug: string;
  name: string;
  generalId: string;
  /** 소유자가 만든 초대 링크 토큰 (무제한, 1일) */
  token: string;
}

/**
 * owner가 새 워크스페이스를 만들고, 초대 링크로 members를 참여시킨다 (API).
 * 워크스페이스 생성 한도(사용자당 시간당 5개)는 테스트마다 비운다(helpers의 isolate)
 */
export async function testWorkspace(
  owner: Api,
  members: Api[] = [],
  prefix = 'qa-adm',
): Promise<TestWorkspace> {
  const t = tag();
  const name = `QA 관리 ${t}`;
  const r = await owner.call('POST', '/workspaces', { name, slug: `${prefix}-${t}` });
  if (r.status !== 201) throw new Error(`create workspace: ${r.status} ${JSON.stringify(r.body)}`);
  const ws = r.body.workspace as { id: string; slug: string; name: string };
  const link = await owner.call('POST', `/workspaces/${ws.id}/invite-links`, {
    expiresIn: '1d',
    maxUses: null,
  });
  if (link.status !== 201) throw new Error(`invite link: ${link.status}`);
  const token = link.body.token as string;
  for (const m of members) await join(m, token);
  return { id: ws.id, slug: ws.slug, name: ws.name, generalId: r.body.generalChannel.id, token };
}

export async function join(m: Api, token: string) {
  const a = await m.call('POST', `/invites/${token}/accept`);
  if (a.status !== 200 && a.status !== 201)
    throw new Error(`accept: ${a.status} ${JSON.stringify(a.body)}`);
  return a.body;
}

/**
 * 어느 워크스페이스에도 속하지 않은 임시 계정을 DB에 만든다 (비밀번호는 시드와 같다).
 * "활성 워크스페이스가 하나도 남지 않으면 로그아웃" 같은 경우는 시드 계정으로 만들 수 없다(모두 sae-a 멤버)
 */
export function tempUser(name = 'QA 임시'): string {
  const handle = `qa-adm-${tag()}`;
  sql(
    `INSERT INTO users (id, email, email_verified_at, password_hash, name, timezone)
     SELECT '${randomUUID()}', '${handle}@sae-a.test', now(), password_hash, '${name}', 'Asia/Seoul'
     FROM users WHERE email = 'alice@sae-a.test'`,
  );
  return handle;
}

/** 페이지 없이 API로만 로그인 (컨텍스트는 테스트 끝에 닫힌다) */
export async function apiOnly(browser: Browser, handle: string): Promise<Api> {
  const ctx = await newContext(browser);
  return apiLogin(ctx.request, handle);
}

/** 워크스페이스를 열고 사이드바 제목이 그 이름이 될 때까지 기다린다 */
export async function openWorkspace(page: Page, ws: { id: string; name: string }, path = '') {
  await page.goto(`/w/${ws.id}${path}`);
  await expect(sidebar(page).getByRole('heading', { level: 1 })).toHaveText(ws.name, {
    timeout: 15_000,
  });
}

export const railLink = (page: Page, name: string) =>
  rail(page).getByRole('link', { name: new RegExp(`^${escapeRe(name)}`) });
export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 사이드바 워크스페이스 메뉴를 연다 (관리자: 설정·멤버 관리, 모두: 나가기) */
export async function openWorkspaceMenu(page: Page, wsName: string) {
  // 대화방을 열면 입력창이 늦게 자동 포커스를 가져가 막 열린 메뉴를 닫는다(Radix: 바깥 포커스 → 닫힘).
  // 입력창이 있으면 포커스를 받은 뒤에 연다
  if (!/\/admin/.test(page.url())) await expect(composer(page)).toBeFocused({ timeout: 15_000 });
  await sidebar(page).getByRole('button', { name: wsName, exact: true }).click();
  const menu = page.getByRole('menu', { name: `${wsName} 메뉴` });
  await expect(menu).toBeVisible();
  return menu;
}

/** 관리 화면 멤버 표 */
export const memberTable = (page: Page) => page.getByRole('table', { name: /^멤버 목록/ });
export const memberRow = (page: Page, name: string) =>
  memberTable(page)
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: new RegExp(escapeRe(name)) }) });
export const memberMenuButton = (page: Page, name: string) =>
  page.getByRole('button', { name: `${name} 관리`, exact: true });

/** API: 멤버 상태·역할 바꾸기 */
export async function patchMember(api: Api, wid: string, uid: string, body: unknown) {
  const r = await api.call('PATCH', `/workspaces/${wid}/members/${uid}`, body);
  if (r.status !== 200) throw new Error(`patch member: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

/** Presigned PUT으로 스토리지에 올린다 (아바타·아이콘) */
export async function putUpload(
  request: APIRequestContext,
  upload: { url: string; headers: Record<string, string> },
  body: Buffer,
) {
  const r = await request.put(upload.url, { headers: upload.headers, data: body });
  if (!r.ok()) throw new Error(`PUT upload: ${r.status()}`);
}
