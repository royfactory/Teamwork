// 디자인 검토 수정 중 테스트로 확인할 수 있는 것: UX-03 확인 대화상자, 메시지 툴바 키보드 접근 (06 §8)
import { type Page } from '@playwright/test';
import {
  apiOf,
  composer,
  createChannel,
  expect,
  loginAs,
  messageLog,
  sidebar,
  test,
  unique,
  uniqueName,
  userIds,
} from './helpers';

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 2, name });
async function open(page: Page, wid: string, cid: string, name: string) {
  await page.goto(`/w/${wid}/c/${cid}`);
  await expect(heading(page, name)).toBeVisible({ timeout: 15_000 });
}
const details = async (page: Page) => {
  await page.getByRole('button', { name: '채널 정보' }).click();
  const d = page.getByRole('dialog', { name: '채널 정보' });
  await expect(d).toBeVisible();
  return d;
};

test('UX-03 CH-04 채널 나가기는 확인 대화상자를 거친다 (취소하면 그대로)', async ({ browser }) => {
  const carol = await loginAs(browser, 'carol');
  const api = apiOf(carol);
  const wid = api.ws('sae-a').id;
  const c = await createChannel(api, wid, uniqueName('qa-leave'));
  await open(carol, wid, c.id, c.name);
  const info = await details(carol);
  await info.getByRole('button', { name: '채널 나가기' }).click();
  const confirm = carol.getByRole('dialog', { name: `#${c.name} 채널에서 나갈까요?` });
  await expect(confirm).toContainText('비공개 채널은 나가면 다시 초대받아야 들어올 수 있습니다.');
  await confirm.getByRole('button', { name: '취소' }).click();
  await expect(confirm).toHaveCount(0);
  expect((await api.channelByName(wid, c.name))?.id).toBe(c.id); // 아직 멤버
  await info.getByRole('button', { name: '채널 나가기' }).click();
  await confirm.getByRole('button', { name: '채널 나가기' }).click();
  await expect(sidebar(carol).getByRole('link', { name: c.name, exact: true })).toHaveCount(0);
  await expect.poll(async () => await api.channelByName(wid, c.name)).toBeUndefined();
});

test('UX-03 CH-05 채널 보관은 확인 대화상자를 거친다 (취소하면 그대로)', async ({ browser }) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const c = await createChannel(api, wid, uniqueName('qa-archive'));
  await open(alice, wid, c.id, c.name);
  const info = await details(alice);
  await info.getByRole('button', { name: '채널 보관' }).click();
  const confirm = alice.getByRole('dialog', { name: `#${c.name} 채널을 보관할까요?` });
  await expect(confirm).toContainText('보관하면 읽기 전용이 되고 사이드바에서 사라집니다.');
  await confirm.getByRole('button', { name: '취소' }).click();
  await expect(confirm).toHaveCount(0);
  const get = async () => (await api.call('GET', `/workspaces/${wid}/channels/${c.id}`)).body;
  expect((await get()).archivedAt).toBeNull();
  await info.getByRole('button', { name: '채널 보관' }).click();
  await confirm.getByRole('button', { name: '채널 보관' }).click();
  await expect(sidebar(alice).getByRole('link', { name: c.name, exact: true })).toHaveCount(0);
  await expect.poll(async () => (await get()).archivedAt).not.toBeNull();
});

test('UX-03 CH-04 멤버 내보내기는 확인 대화상자를 거친다 (취소하면 그대로)', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const [carolId] = await userIds(api, wid, ['carol']);
  const c = await createChannel(api, wid, uniqueName('qa-remove'), [carolId!]);
  await open(alice, wid, c.id, c.name);
  const info = await details(alice);
  const members = info.getByRole('list', { name: /^멤버 \(\d+\)$/ });
  await expect(members.getByRole('listitem')).toHaveCount(2);
  const row = members.getByRole('listitem').filter({ hasText: '박서연' });
  await row.getByRole('button', { name: '내보내기' }).click();
  const confirm = alice.getByRole('dialog', { name: '박서연님을 채널에서 내보낼까요?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: '취소' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(members.getByRole('listitem')).toHaveCount(2);
  await row.getByRole('button', { name: '내보내기' }).click();
  await confirm.getByRole('button', { name: '내보내기' }).click();
  await expect(members.getByRole('listitem')).toHaveCount(1);
  await alice.keyboard.press('Escape');
  await expect(messageLog(alice).getByText('박서연님이 나갔습니다')).toBeVisible();
});

test('MSG-08 06 §8 메시지 목록에서 ↑/↓로 행을 옮겨 다니고, 포커스한 행의 툴바에 Tab으로 들어가 편집할 수 있다', async ({
  browser,
}) => {
  const alice = await loginAs(browser, 'alice');
  const api = apiOf(alice);
  const wid = api.ws('sae-a').id;
  const c = await createChannel(api, wid, uniqueName('qa-keys'));
  const texts = [unique('키보드 1'), unique('키보드 2'), unique('키보드 3')];
  for (const t of texts) await api.send(wid, c.id, t);
  await open(alice, wid, c.id, c.name);
  await expect(messageLog(alice).getByText(texts[2]!)).toBeVisible();
  const focusedText = () =>
    alice.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return el?.hasAttribute('data-message-row') ? el.textContent : null;
    });
  await messageLog(alice).focus();
  await alice.keyboard.press('ArrowUp'); // 목록에서 처음 ↑: 화면에 보이는 마지막 메시지
  await expect.poll(focusedText).toContain(texts[2]);
  const row3 = messageLog(alice).locator('[data-message-row]', { hasText: texts[2] });
  await expect(row3).toHaveAccessibleName(/^지은, /); // "작성자, 시각"
  await expect(row3.getByRole('toolbar', { name: '메시지 작업' })).toBeVisible(); // 포커스로 툴바 표시
  await alice.keyboard.press('ArrowUp');
  await expect.poll(focusedText).toContain(texts[1]);
  await alice.keyboard.press('ArrowDown');
  await expect.poll(focusedText).toContain(texts[2]);
  // Tab 한 번으로 툴바에 들어가고(roving tabindex, 첫 버튼), →/←/End로 버튼 사이를 옮긴다 (WAI-ARIA toolbar)
  await alice.keyboard.press('Tab');
  await expect(row3.getByRole('button', { name: ':thumbsup:(으)로 반응' })).toBeFocused();
  await alice.keyboard.press('ArrowRight');
  await expect(row3.getByRole('button', { name: ':white_check_mark:(으)로 반응' })).toBeFocused();
  await alice.keyboard.press('End');
  await expect(row3.getByRole('button', { name: '더보기' })).toBeFocused();
  await alice.keyboard.press('ArrowLeft');
  await expect(row3.getByRole('button', { name: '삭제' })).toBeFocused();
  await alice.keyboard.press('ArrowLeft');
  await expect(row3.getByRole('button', { name: '편집' })).toBeFocused();
  await alice.keyboard.press('Enter');
  const editor = alice.getByRole('textbox', { name: '메시지 편집' });
  await expect(editor).toBeVisible();
  await alice.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(composer(alice)).toBeFocused();
});
