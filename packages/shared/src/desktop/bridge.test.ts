import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DESKTOP_SETTINGS,
  DESKTOP_IPC,
  DesktopBadgeArgs,
  DesktopSetLanguageArgs,
  DesktopSettings,
  DesktopShowNotificationArgs,
  UpdateDesktopSettingsArgs,
  desktopDeepLinkUrl,
  parseDesktopDeepLink,
} from './bridge.js';

const CH = '0193a1b2-0000-7000-8000-000000000001';
const MSG = '0193a1b2-0000-7000-8000-000000000002';
const ROOT = '0193a1b2-0000-7000-8000-000000000003';

describe('DESK-05 딥링크 파싱', () => {
  it('채널 링크', () => {
    expect(parseDesktopDeepLink(`saeaweave://workspace/sae-a/channel/${CH}`)).toEqual({
      workspaceSlug: 'sae-a',
      channelId: CH,
      messageId: null,
      threadRootId: null,
    });
  });
  it('메시지 링크와 스레드 답글', () => {
    expect(
      parseDesktopDeepLink(`saeaweave://workspace/sae-a/channel/${CH}/message/${MSG}`),
    ).toMatchObject({
      messageId: MSG,
      threadRootId: null,
    });
    expect(
      parseDesktopDeepLink(
        `saeaweave://workspace/sae-a/channel/${CH}/message/${MSG}?thread=${ROOT}`,
      ),
    ).toMatchObject({ messageId: MSG, threadRootId: ROOT });
  });
  it('스킴 대소문자·끝 슬래시(Windows)·대문자 UUID를 받는다', () => {
    expect(
      parseDesktopDeepLink(`SAEAWEAVE://workspace/sae-a/channel/${CH.toUpperCase()}/`),
    ).toMatchObject({ channelId: CH });
  });
  it('만든 URL을 다시 파싱하면 같다', () => {
    const l = { workspaceSlug: 'dev-team', channelId: CH, messageId: MSG, threadRootId: ROOT };
    expect(parseDesktopDeepLink(desktopDeepLinkUrl(l))).toEqual(l);
  });
  it.each([
    ['다른 스킴', `https://workspace/sae-a/channel/${CH}`],
    ['다른 경로', `saeaweave://settings/sae-a/channel/${CH}`],
    ['UUID가 아님', 'saeaweave://workspace/sae-a/channel/123'],
    ['slug 규칙 위반', `saeaweave://workspace/Sae_A/channel/${CH}`],
    ['인코딩된 경로 조작', `saeaweave://workspace/sae-a/channel/${CH}%2F..%2F`],
    ['남는 경로', `saeaweave://workspace/sae-a/channel/${CH}/message/${MSG}/x`],
    ['다른 쿼리', `saeaweave://workspace/sae-a/channel/${CH}?next=https://evil.test`],
    ['조각', `saeaweave://workspace/sae-a/channel/${CH}#x`],
    ['메시지 없는 스레드', `saeaweave://workspace/sae-a/channel/${CH}?thread=${ROOT}`],
    ['너무 김', `saeaweave://workspace/sae-a/channel/${CH}?${'a'.repeat(600)}`],
    ['문자열 아님', 42],
  ])('%s → null', (_name, raw) => {
    expect(parseDesktopDeepLink(raw)).toBeNull();
  });
});

describe('DESK 브리지 인자 검증', () => {
  const target = { wid: ROOT, channelId: CH, messageId: MSG, threadRootId: null };
  it('DESK-02 알림 인자', () => {
    const ok = {
      tag: 't',
      title: '김지은 · #배포',
      body: '안녕',
      silent: false,
      kind: 'mention',
      target,
    };
    expect(DesktopShowNotificationArgs.safeParse(ok).success).toBe(true);
    expect(DesktopShowNotificationArgs.safeParse({ ...ok, title: '' }).success).toBe(false);
    expect(DesktopShowNotificationArgs.safeParse({ ...ok, body: 'x'.repeat(201) }).success).toBe(
      false,
    );
    expect(
      DesktopShowNotificationArgs.safeParse({ ...ok, target: { ...target, wid: 'x' } }).success,
    ).toBe(false);
  });
  it('DESK-02 뱃지는 0 이상의 정수', () => {
    expect(DesktopBadgeArgs.safeParse({ mentionCount: 3, hasUnread: true }).success).toBe(true);
    expect(DesktopBadgeArgs.safeParse({ mentionCount: -1, hasUnread: true }).success).toBe(false);
    expect(DesktopBadgeArgs.safeParse({ mentionCount: 1.5, hasUnread: true }).success).toBe(false);
  });
  it('DESK-03 설정 기본값(트레이에 남기·자동 실행 켬), 모르는 키는 거부', () => {
    expect(DesktopSettings.parse(DEFAULT_DESKTOP_SETTINGS)).toEqual({
      closeToTray: true,
      launchAtLogin: true,
      flashOnMention: true,
    });
    expect(UpdateDesktopSettingsArgs.safeParse({ closeToTray: false }).success).toBe(true);
    expect(UpdateDesktopSettingsArgs.safeParse({}).success).toBe(false);
    expect(UpdateDesktopSettingsArgs.safeParse({ webOrigin: 'https://evil.test' }).success).toBe(
      false,
    );
  });
});

describe('UX-07 셸 메뉴 언어', () => {
  it('UX-07 setLanguage는 ko·en만 받고 다른 값·키는 거부', () => {
    expect(DesktopSetLanguageArgs.safeParse({ language: 'ko' }).success).toBe(true);
    expect(DesktopSetLanguageArgs.safeParse({ language: 'en' }).success).toBe(true);
    for (const bad of [
      { language: 'ja' },
      { language: null },
      { language: 'EN' },
      {},
      { language: 'ko', extra: 1 },
    ])
      expect(DesktopSetLanguageArgs.safeParse(bad).success).toBe(false);
  });
  it('UX-07 IPC 채널 이름이 있고 다른 채널과 겹치지 않는다', () => {
    expect(DESKTOP_IPC.setLanguage).toBe('weave:desktop:set-language');
    const names = Object.values(DESKTOP_IPC);
    expect(new Set(names).size).toBe(names.length);
  });
});
