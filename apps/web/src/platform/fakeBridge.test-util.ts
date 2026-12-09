import {
  DEFAULT_DESKTOP_SETTINGS,
  type DesktopCommand,
  type DesktopDeepLink,
  type DesktopNotificationTarget,
  type DesktopUpdateReady,
  type WeaveDesktopBridge,
} from '@weave/shared';
import { vi } from 'vitest';

/** 테스트용 가짜 데스크톱 브리지. emit으로 셸 → 웹 신호를 흉내 낸다 */
export function fakeBridge(notifyPermission: 'granted' | 'denied' = 'granted') {
  const subs = {
    click: new Set<(t: DesktopNotificationTarget) => void>(),
    link: new Set<(l: DesktopDeepLink) => void>(),
    command: new Set<(c: DesktopCommand) => void>(),
    update: new Set<(u: DesktopUpdateReady) => void>(),
  };
  let settings = { ...DEFAULT_DESKTOP_SETTINGS };
  const on =
    <T>(set: Set<(v: T) => void>) =>
    (cb: (v: T) => void) => {
      set.add(cb);
      return () => set.delete(cb);
    };
  const bridge = {
    version: '0.1.0',
    platform: 'win32' as const,
    getInfo: vi.fn(async () => ({
      version: '0.1.0',
      platform: 'win32' as const,
      notifyPermission,
    })),
    showNotification: vi.fn(async () => {}),
    setBadge: vi.fn(async () => {}),
    setDndState: vi.fn(async () => {}),
    getSettings: vi.fn(async () => settings),
    updateSettings: vi.fn(async (a: Partial<typeof settings>) => {
      settings = { ...settings, ...a };
      return settings;
    }),
    restartToUpdate: vi.fn(async () => {}),
    onNotificationClick: vi.fn(on(subs.click)),
    onDeepLink: vi.fn(on(subs.link)),
    onCommand: vi.fn(on(subs.command)),
    onUpdateReady: vi.fn(on(subs.update)),
  } satisfies WeaveDesktopBridge;
  return {
    bridge,
    install: () => {
      window.weaveDesktop = bridge;
    },
    uninstall: () => {
      delete window.weaveDesktop;
    },
    emit: {
      click: (t: DesktopNotificationTarget) => subs.click.forEach((cb) => cb(t)),
      link: (l: DesktopDeepLink) => subs.link.forEach((cb) => cb(l)),
      command: (c: DesktopCommand) => subs.command.forEach((cb) => cb(c)),
      update: (u: DesktopUpdateReady) => subs.update.forEach((cb) => cb(u)),
    },
    listeners: () => subs.click.size + subs.link.size + subs.command.size + subs.update.size,
  };
}
