import type { Browser, BrowserContextOptions, Page } from '@playwright/test';
import { apiOf, composer, expect, loginAs, rail, sidebar, test, unique, userIds } from './helpers';

// 브라우저 알림은 headless에서 OS에 뜨지 않고, headless-shell은 컨텍스트에 권한을 줘도 Notification.permission이
// 'denied'다. 그래서 Notification을 기록용으로 감싸고 권한 상태를 흉내 낸다(granted / 처음 상태 default).
// requestPermission을 부르면 granted가 되고 호출 횟수를 센다
const RECORD_NOTIFICATIONS = (initial: string) => {
  const w = window as unknown as {
    __notes: Array<{ title: string; body?: string; onclick?: () => void }>;
    __reqs: number;
    __perm: NotificationPermission;
  };
  w.__notes = [];
  w.__reqs = 0;
  w.__perm = initial as NotificationPermission;
  class Rec {
    title: string;
    body?: string;
    onclick?: () => void;
    constructor(title: string, opts?: NotificationOptions) {
      this.title = title;
      this.body = opts?.body;
      w.__notes.push(this);
    }
    close() {}
    static get permission() {
      return w.__perm;
    }
    static requestPermission() {
      w.__reqs++;
      w.__perm = 'granted';
      return Promise.resolve(w.__perm);
    }
  }
  (window as unknown as { Notification: unknown }).Notification = Rec;
};
async function notifyPage(
  browser: Browser,
  handle: string,
  granted = true,
  extra: BrowserContextOptions = {},
) {
  const page = await loginAs(browser, handle, {
    readAll: false,
    context: extra,
    beforeGoto: (p) => void p.addInitScript(RECORD_NOTIFICATIONS, granted ? 'granted' : 'default'),
  });
  return page;
}
const notes = (p: Page) =>
  p.evaluate(
    () =>
      (window as any).__notes.map((n: { title: string; body?: string }) => ({
        title: n.title,
        body: n.body,
      })) as Array<{ title: string; body?: string }>,
  );
const meMenu = (p: Page) => rail(p).getByRole('button', { name: /^내 상태와 프로필/ });

async function dmBetween(a: Page, b: Page) {
  const api = apiOf(a);
  const wid = api.ws('sae-a').id;
  const dm = (
    await api.call('POST', `/workspaces/${wid}/conversations/dm`, { userIds: [apiOf(b).userId] })
  ).body;
  return { wid, dm, api };
}

test('NOTI-04 웹은 첫 진입에 알림 권한을 묻지 않고, 사이드바 배너의 [알림 켜기]로 묻는다', async ({
  browser,
}) => {
  const bob = await notifyPage(browser, 'bob', false);
  await expect(bob.getByRole('button', { name: '알림 켜기' })).toBeVisible();
  expect(await bob.evaluate(() => (window as any).__reqs)).toBe(0);
  await bob.getByRole('button', { name: '알림 켜기' }).click();
  await expect.poll(() => bob.evaluate(() => (window as any).__reqs)).toBe(1);
  // 닫기
  const other = await notifyPage(browser, 'carol', false);
  await other.getByRole('button', { name: '알림 안내 닫기' }).click();
  await expect(other.getByRole('button', { name: '알림 켜기' })).toHaveCount(0);
});

test('NOTI-04 같은 사용자의 활성 클라이언트가 여러 개면 한 곳에만 알림을 띄우고, 알림에는 보낸 사람·대화방·미리보기(100자)가 있으며 누르면 그 메시지로 간다', async ({
  browser,
}) => {
  const [bob1, bob2] = [await notifyPage(browser, 'bob'), await notifyPage(browser, 'bob')];
  const alice = await loginAs(browser, 'alice');
  const { wid, dm, api } = await dmBetween(alice, bob1);
  const text = `${unique('알림 미리보기')} ${'가'.repeat(150)}`;
  const m = await api.send(wid, dm.id, text);
  await expect
    .poll(async () => (await notes(bob1)).length + (await notes(bob2)).length, { timeout: 8_000 })
    .toBe(1);
  // 다른 메시지가 한 번 더 와도 각 메시지는 한 곳에만
  await api.send(wid, dm.id, unique('두 번째'));
  await expect
    .poll(async () => (await notes(bob1)).length + (await notes(bob2)).length, { timeout: 8_000 })
    .toBe(2);
  const where = (await notes(bob1)).length ? bob1 : bob2;
  const [n] = await notes(where);
  expect(n!.title).toContain('지은');
  expect([...(n!.body ?? '')].length).toBeLessThanOrEqual(100);
  expect(n!.body).toContain('알림 미리보기');
  // 누르면 그 메시지로 이동
  await where.evaluate(() => (window as any).__notes[0].onclick());
  await expect(where.getByRole('heading', { level: 2, name: '지은' })).toBeVisible({
    timeout: 10_000,
  });
  await expect(where.locator(`#msg-${m.id}`)).toBeVisible();
});

test('NOTI-04 그 대화방을 이미 보고 있고 창에 포커스가 있으면 알림을 띄우지 않는다', async ({
  browser,
}) => {
  const bob = await notifyPage(browser, 'bob');
  const alice = await loginAs(browser, 'alice');
  const { wid, dm, api } = await dmBetween(alice, bob);
  await bob.goto(`/w/${wid}/c/${dm.id}`);
  await expect(composer(bob)).toBeVisible({ timeout: 15_000 });
  await bob.bringToFront();
  const t = unique('보는 중');
  await api.send(wid, dm.id, t);
  await expect(bob.getByTestId('message-list').getByText(t)).toBeVisible({ timeout: 5_000 });
  // 다른 대화방에서 온 것은 알린다 (대조군)
  const carol = await loginAs(browser, 'carol');
  const c2 = await dmBetween(carol, bob);
  await apiOf(carol).send(c2.wid, c2.dm.id, unique('다른 대화방'));
  await expect.poll(async () => (await notes(bob)).length, { timeout: 8_000 }).toBe(1);
  expect((await notes(bob))[0]!.body).toContain('다른 대화방');
});

test('NOTI-04 설정에서 "미리보기 숨기기"를 켜면 알림에 본문이 보이지 않는다', async ({
  browser,
}) => {
  const bob = await notifyPage(browser, 'bob');
  const alice = await loginAs(browser, 'alice');
  const b = apiOf(bob);
  await rail(bob).getByRole('button', { name: '설정' }).click();
  const dlg = bob.getByRole('dialog', { name: '설정' });
  await dlg.getByRole('tab', { name: '알림 설정' }).click();
  const hide = dlg
    .getByRole('switch', { name: '알림에 메시지 미리보기 숨기기' })
    .or(dlg.getByRole('checkbox', { name: '알림에 메시지 미리보기 숨기기' }));
  try {
    await hide.click();
    await expect
      .poll(async () => (await b.call('GET', '/me/preferences')).body.notifyShowPreview)
      .toBe(false);
    await bob.keyboard.press('Escape');
    const { wid, dm, api } = await dmBetween(alice, bob);
    await api.send(wid, dm.id, unique('비밀 본문'));
    await expect.poll(async () => (await notes(bob)).length, { timeout: 8_000 }).toBe(1);
    const [n] = await notes(bob);
    expect(n!.body ?? '').not.toContain('비밀 본문');
    expect(n!.body).toBe('새 메시지가 있습니다');
  } finally {
    await b.call('PATCH', '/me/preferences', { notifyShowPreview: true });
  }
});

test('NOTI-04 백그라운드 탭·닫힌 브라우저용 Web Push: 서비스 워커를 등록한다 (실제 푸시 수신은 서버 통합 테스트 memory push로 대신)', async ({
  browser,
}) => {
  const bob = await notifyPage(browser, 'bob');
  await expect
    .poll(() => bob.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())), {
      timeout: 10_000,
    })
    .toBe(true);
  const scope = await bob.evaluate(
    async () => (await navigator.serviceWorker.getRegistration())!.scope,
  );
  expect(scope).toMatch(/\/$/);
});

// ───────────────────────────── NOTI-03 알림 설정
test('NOTI-03 전역 설정(모든 새 메시지/멘션·DM·키워드만(기본)/받지 않음), 스레드 알림, 키워드(최대 20개), 알림 소리를 화면에서 바꾸고 저장된다', async ({
  browser,
}) => {
  const frank = await loginAs(browser, 'frank');
  const api = apiOf(frank);
  const wid = api.ws('sae-a').id;
  await api.call('PATCH', `/workspaces/${wid}/me/notifications`, {
    notifyDefault: 'mentions',
    notifyThreads: 'all',
    keywords: [],
  });
  await rail(frank).getByRole('button', { name: '설정' }).click();
  const dlg = frank.getByRole('dialog', { name: '설정' });
  await dlg.getByRole('tab', { name: '알림 설정' }).click();
  const def = dlg.getByRole('combobox', { name: '알림 받을 메시지' }).first();
  await expect(def).toHaveValue('mentions'); // 기본값
  await expect(def.locator('option')).toHaveText([
    '모든 새 메시지',
    'DM, 멘션, 키워드만',
    '받지 않음',
  ]);
  const thr = dlg.getByRole('combobox', { name: '팔로우한 스레드' }).first();
  await expect(thr.locator('option')).toHaveText(['모든 답글', '멘션만']);
  await def.selectOption('all');
  await thr.selectOption('mentions');
  const kw = dlg.getByRole('textbox', { name: /알림 키워드/ }).first();
  await kw.fill('배포, 장애');
  await dlg.getByRole('button', { name: '추가' }).first().click();
  await expect(dlg.getByRole('button', { name: '키워드 삭제: 배포' })).toBeVisible();
  await expect(dlg.getByText(/\(2\/20\)/)).toBeVisible();
  await dlg.getByRole('button', { name: '키워드 삭제: 장애' }).click();
  const sound = dlg
    .getByRole('switch', { name: '알림 소리' })
    .or(dlg.getByRole('checkbox', { name: '알림 소리' }));
  await sound.click();
  try {
    await expect
      .poll(async () => (await api.call('GET', `/workspaces/${wid}/me/notifications`)).body)
      .toMatchObject({ notifyDefault: 'all', notifyThreads: 'mentions', keywords: ['배포'] });
    await expect
      .poll(async () => (await api.call('GET', '/me/preferences')).body.notifySound)
      .toBe(false);
    // 20개를 넘기면 더 넣지 못한다
    await api.call('PATCH', `/workspaces/${wid}/me/notifications`, {
      keywords: Array.from({ length: 20 }, (_, i) => `k${i}`),
    });
    await frank.reload();
    await rail(frank).getByRole('button', { name: '설정' }).click();
    await frank
      .getByRole('dialog', { name: '설정' })
      .getByRole('tab', { name: '알림 설정' })
      .click();
    await expect(frank.getByText(/\(20\/20\)/)).toBeVisible();
    await expect(
      frank.getByRole('dialog', { name: '설정' }).getByRole('button', { name: '추가' }).first(),
    ).toBeDisabled();
  } finally {
    await api.call('PATCH', `/workspaces/${wid}/me/notifications`, {
      notifyDefault: 'mentions',
      notifyThreads: 'all',
      keywords: [],
    });
    await api.call('PATCH', '/me/preferences', { notifySound: true });
  }
});

test('NOTI-03 대화방별로 전역 설정을 덮어쓴다: 대화방 메뉴의 알림 기본 설정 따르기 / 모든 메시지 / 멘션만 / 끄기', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const random = await api.channelByName(wid, 'random');
  await alice.goto(`/w/${wid}/c/${random.id}`);
  await expect(composer(alice)).toBeVisible({ timeout: 15_000 });
  await alice.getByRole('button', { name: '대화방 메뉴' }).click();
  for (const label of ['알림: 기본 설정 따르기', '알림: 모든 메시지', '알림: 멘션만', '알림: 끄기'])
    await expect(alice.getByRole('menuitemcheckbox', { name: label })).toBeVisible();
  await expect(
    alice.getByRole('menuitemcheckbox', { name: '알림: 기본 설정 따르기' }),
  ).toHaveAttribute('aria-checked', 'true');
  await alice.getByRole('menuitemcheckbox', { name: '알림: 멘션만' }).click();
  try {
    await expect.poll(async () => (await api.channelByName(wid, 'random')).notify).toBe('mentions');
  } finally {
    await api.call('PATCH', `/workspaces/${wid}/channels/${random.id}/me`, { notify: 'default' });
  }
});

// ───────────────────────────── NOTI-05 방해금지
test('NOTI-05 수동 방해금지(30분/1시간/2시간/내일까지/직접 지정)를 켜면 알림이 오지 않고 뱃지는 쌓이며, 다른 사람에게 방해금지 표시와 DM 안내가 보인다', async ({
  browser,
}) => {
  const bob = await notifyPage(browser, 'bob');
  const alice = await loginAs(browser, 'alice');
  const b = apiOf(bob);
  try {
    await meMenu(bob).click();
    await bob.getByRole('menuitem', { name: '알림 일시 중지…' }).click();
    const dlg = bob.getByRole('dialog', { name: '알림 일시 중지' });
    for (const name of ['30분', '1시간', '2시간', '내일 오전 9시까지', '직접 지정'])
      await expect(dlg.getByRole('radio', { name })).toBeVisible();
    await expect(dlg.getByRole('radio')).toHaveCount(5);
    await dlg.getByRole('radio', { name: '1시간' }).check();
    await dlg.getByRole('button', { name: '일시 중지' }).click();
    await expect(dlg).toHaveCount(0);
    const until = (await b.call('GET', '/me/dnd')).body.manualUntil;
    const mins = (new Date(until).getTime() - Date.now()) / 60_000;
    expect(mins).toBeGreaterThan(58);
    expect(mins).toBeLessThanOrEqual(60);
    await meMenu(bob).click();
    await expect(bob.getByRole('menuitem', { name: /^알림 다시 켜기 \(/ })).toBeVisible();
    await bob.keyboard.press('Escape');
    // 다른 사람: 아바타에 방해금지 표시, DM 안내
    const { wid, dm, api } = await dmBetween(alice, bob);
    await alice.reload();
    const link = sidebar(alice).getByRole('link', { name: '이민준', exact: true });
    await expect(
      link.getByRole('img', { name: '방해금지 중' }).or(link.locator('[data-presence="dnd"]')),
    ).toBeVisible({ timeout: 10_000 });
    await link.click();
    await expect(alice.getByText(/이민준님은 현재 방해금지 중입니다/)).toBeVisible();
    // 알림은 오지 않고 뱃지(안 읽음)는 쌓인다
    await api.send(wid, dm.id, unique('방해금지 중 DM'));
    await expect
      .poll(
        async () =>
          (await b.call('GET', `/workspaces/${wid}/bootstrap`)).body.channels.find(
            (c: { id: string }) => c.id === dm.id,
          ).hasUnread,
      )
      .toBe(true);
    expect(await notes(bob)).toEqual([]);
    // 다시 켜기
    await meMenu(bob).click();
    await bob.getByRole('menuitem', { name: /^알림 다시 켜기 \(/ }).click();
    await expect.poll(async () => (await b.call('GET', '/me/dnd')).body.activeUntil).toBeNull();
    expect(await notes(bob)).toEqual([]); // 밀린 알림을 한꺼번에 보내지 않는다
    await api.send(wid, dm.id, unique('다시 켠 뒤'));
    await expect.poll(async () => (await notes(bob)).length, { timeout: 8_000 }).toBe(1);
  } finally {
    await b.call('DELETE', '/me/dnd');
  }
});

test('NOTI-05 스케줄: 요일별 방해금지 시간대를 내 시간대 기준으로 정한다', async ({ browser }) => {
  const noah = await loginAs(browser, 'noah');
  const api = apiOf(noah);
  try {
    await rail(noah).getByRole('button', { name: '설정' }).click();
    const dlg = noah.getByRole('dialog', { name: '설정' });
    await dlg.getByRole('tab', { name: '알림 설정' }).click();
    const sched = dlg
      .getByRole('region', { name: '방해금지 시간표' })
      .or(dlg.locator('section[aria-labelledby="noti-dnd"]'));
    await sched
      .getByRole('checkbox', { name: '월요일' })
      .or(sched.getByRole('checkbox', { name: '월' }))
      .check();
    await sched.getByLabel(/^(월요일|월) 시작 시각$/).fill('22:00');
    await sched.getByLabel(/^(월요일|월) 끝 시각$/).fill('08:00');
    await sched.getByRole('button', { name: '시간표 저장' }).click();
    await expect
      .poll(async () => (await api.call('GET', '/me/dnd')).body.schedule)
      .toEqual({ mon: ['22:00', '08:00'] });
  } finally {
    await api.call('PUT', '/me/dnd/schedule', { schedule: null });
  }
});

// ───────────────────────────── NOTI-06 이메일
test('NOTI-06 설정에서 이메일 알림을 끌 수 있고, 메일의 수신 거부 링크(/unsubscribe/:token)로도 끈다', async ({
  browser,
}) => {
  const paul = await loginAs(browser, 'paul');
  const api = apiOf(paul);
  const wid = api.ws('sae-a').id;
  const { unsubscribeToken } = (await import(
    // 서버 빌드 결과의 순수 함수 (개발 기본 비밀값)
    '../../../apps/server/dist/modules/notifications/unsubscribe.js' as string
  )) as { unsubscribeToken: (s: string, u: string, w: string) => string };
  const { DEV_UNSUBSCRIBE_SECRET } = (await import(
    '../../../apps/server/dist/config.js' as string
  )) as { DEV_UNSUBSCRIBE_SECRET: string };
  try {
    await api.call('PATCH', `/workspaces/${wid}/me/notifications`, { emailNotify: true });
    const token = unsubscribeToken(
      process.env.WEAVE_EMAIL_UNSUBSCRIBE_SECRET ?? DEV_UNSUBSCRIBE_SECRET,
      api.userId,
      wid,
    );
    const anon = await browser.newContext();
    try {
      const p = await anon.newPage();
      await p.goto(`/unsubscribe/${token}`);
      await expect(p.getByRole('heading', { name: '이메일 알림 수신 거부' })).toBeVisible({
        timeout: 15_000,
      });
      await p.getByRole('button', { name: '이메일 알림 끄기' }).click();
      await expect(p.getByText('세아상역 워크스페이스의 이메일 알림을 껐습니다.')).toBeVisible();
      // 위조 토큰
      await p.goto(`/unsubscribe/${token.slice(0, -4)}AAAA`);
      await p
        .getByRole('button', { name: '이메일 알림 끄기' })
        .click()
        .catch(() => {});
      // 위조 토큰은 거절한다 (문구는 일반 오류 "찾을 수 없거나 볼 권한이 없습니다."로 나온다)
      await expect(p.getByRole('alert')).toBeVisible();
      await expect(p.getByText(/껐습니다/)).toHaveCount(0);
    } finally {
      await anon.close();
    }
    expect((await api.call('GET', `/workspaces/${wid}/me/notifications`)).body.emailNotify).toBe(
      false,
    );
    // 설정 화면의 스위치로 다시 켠다
    await rail(paul).getByRole('button', { name: '설정' }).click();
    const dlg = paul.getByRole('dialog', { name: '설정' });
    await dlg.getByRole('tab', { name: '알림 설정' }).click();
    const sw = dlg
      .getByRole('switch', { name: '이메일 알림' })
      .or(dlg.getByRole('checkbox', { name: '이메일 알림' }));
    await expect(sw).not.toBeChecked();
    await sw.click();
    await expect
      .poll(
        async () => (await api.call('GET', `/workspaces/${wid}/me/notifications`)).body.emailNotify,
      )
      .toBe(true);
  } finally {
    await api.call('PATCH', `/workspaces/${wid}/me/notifications`, { emailNotify: true });
  }
  void userIds;
});

test('NOTI-06 15분 동안 읽지 않은 DM·멘션의 이메일, 1시간에 1통, 묶음은 서버 통합 테스트로 대신한다', async () => {
  test.skip(
    true,
    '서버 통합: m3.test.ts "NOTI-06 DM·멘션을 받고 15분 뒤…1시간에 1통", m3-qa.test.ts "NOTI-06 …한 통에 묶는다" (실시간 15분 대기 불가)',
  );
});
test('NOTI-04 데스크톱 OS 알림(데스크톱이 웹보다 우선)', async () => {
  test.skip(
    true,
    '작성 못 함 — 의존성(DESK, M4). 서버 쪽 우선순위는 m3.test.ts "NOTI-04 연결 중이면 … 데스크톱 > 웹"',
  );
});
