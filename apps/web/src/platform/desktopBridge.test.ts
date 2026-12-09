import type { NotificationPayload } from '@weave/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isDesktop,
  loadDesktopInfo,
  parseMessageLinkEntry,
  resetDesktopForTest,
  setDesktopBadge,
  setDesktopDnd,
  subscribeDesktop,
  useDesktopUpdate,
} from './desktopBridge';
import { fakeBridge } from './fakeBridge.test-util';

const notifier = await import('../features/notifications/notifier');

const W = '0190f0b6-0000-7000-8000-00000000000a';
const C = '0190f0b6-0000-7000-8000-00000000000c';
const M = '0190f0b6-0000-7000-8000-00000000000d';

const payload = (p: Partial<NotificationPayload> = {}): NotificationPayload =>
  ({
    wid: W,
    channelId: C,
    messageId: M,
    threadRootId: null,
    kind: 'mention',
    title: '김지은 · #배포',
    body: '배포 시작합니다',
    tag: `m:${M}`,
    sound: true,
    ...p,
  }) as NotificationPayload;

let fake: ReturnType<typeof fakeBridge>;
beforeEach(() => {
  resetDesktopForTest();
  fake = fakeBridge();
});
afterEach(() => {
  fake.uninstall();
  vi.unstubAllGlobals();
});

describe('DESK 브리지 어댑터 (웹 모드)', () => {
  it('DESK-01 브리지가 없으면 웹 모드: 모든 호출이 아무것도 하지 않는다', async () => {
    expect(isDesktop()).toBe(false);
    expect(await loadDesktopInfo()).toBeNull();
    setDesktopBadge({ mentionCount: 1, hasUnread: true });
    setDesktopDnd(true);
    const off = subscribeDesktop({
      onNotificationClick: vi.fn(),
      onDeepLink: vi.fn(),
      onCommand: vi.fn(),
    });
    off();
    expect(fake.bridge.setBadge).not.toHaveBeenCalled();
    expect(notifier.clientType()).toBe('web');
  });
});

describe('DESK 브리지 어댑터 (데스크톱 모드)', () => {
  beforeEach(() => fake.install());

  it('NOTI-04 focus 프레임 권한은 getInfo().notifyPermission이다 (받기 전에는 denied)', async () => {
    expect(notifier.clientType()).toBe('desktop');
    expect(notifier.notifyPermission()).toBe('denied');
    await loadDesktopInfo();
    expect(notifier.notifyPermission()).toBe('granted');
    expect(notifier.notificationsSupported()).toBe(false); // 브라우저 권한 배너·Web Push 경로를 쓰지 않는다
  });

  it('DESK-02 알림은 new Notification 대신 셸 showNotification으로, 미리보기 숨기기면 i18n 문구', async () => {
    const N = vi.fn();
    vi.stubGlobal('Notification', Object.assign(N, { permission: 'denied' }));
    await loadDesktopInfo();
    notifier.showNotification(payload());
    notifier.showNotification(payload({ body: null, sound: false, threadRootId: C }));
    expect(N).not.toHaveBeenCalled();
    expect(fake.bridge.showNotification).toHaveBeenNthCalledWith(1, {
      tag: `m:${M}`,
      title: '김지은 · #배포',
      body: '배포 시작합니다',
      silent: false,
      kind: 'mention',
      target: { wid: W, channelId: C, messageId: M, threadRootId: null },
    });
    expect(fake.bridge.showNotification).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        body: '새 메시지가 있습니다',
        silent: true,
        target: expect.objectContaining({ threadRootId: C }),
      }),
    );
  });

  it('DESK-02 OS 권한이 denied면 알림을 띄우지 않는다', () => {
    notifier.showNotification(payload()); // getInfo 전 = denied
    expect(fake.bridge.showNotification).not.toHaveBeenCalled();
  });

  it('DESK-02 DESK-03 뱃지·방해금지는 값이 바뀔 때만 보낸다', () => {
    setDesktopBadge({ mentionCount: 2, hasUnread: true });
    setDesktopBadge({ mentionCount: 2, hasUnread: true });
    setDesktopBadge({ mentionCount: 0, hasUnread: true });
    expect(fake.bridge.setBadge).toHaveBeenCalledTimes(2);
    setDesktopDnd(false);
    setDesktopDnd(false);
    setDesktopDnd(true);
    expect(fake.bridge.setDndState.mock.calls).toEqual([[{ active: false }], [{ active: true }]]);
  });

  it('DESK-04 업데이트 준비 신호는 스토어에 담기고, 구독 해지하면 리스너가 남지 않는다', () => {
    const off = subscribeDesktop({
      onNotificationClick: vi.fn(),
      onDeepLink: vi.fn(),
      onCommand: vi.fn(),
    });
    fake.emit.update({ version: '0.2.0' });
    expect(useDesktopUpdate.getState().ready).toEqual({ version: '0.2.0' });
    off();
    expect(fake.listeners()).toBe(0);
  });
});

describe('DESK-05 메시지 링크 진입 판별', () => {
  it('DESK-05 /w/:wid/c/:cid?m= 이면 위치를, 기준 경로를 떼고 돌려준다', () => {
    expect(parseMessageLinkEntry(`/w/${W}/c/${C}`, `?m=${M}`, '')).toEqual({
      wid: W,
      channelId: C,
      messageId: M,
    });
    expect(
      parseMessageLinkEntry(`/code/ports/5180/w/${W}/c/${C}`, `?m=${M}`, '/code/ports/5180'),
    ).toMatchObject({ messageId: M });
    expect(parseMessageLinkEntry(`/w/${W}/c/${C}`, '', '')).toBeNull();
    expect(parseMessageLinkEntry(`/w/${W}/c/${C}`, '?m=x', '')).toBeNull();
    expect(parseMessageLinkEntry(`/w/${W}`, `?m=${M}`, '')).toBeNull();
    expect(parseMessageLinkEntry(`/other/w/${W}/c/${C}`, `?m=${M}`, '/code')).toBeNull();
  });
});
