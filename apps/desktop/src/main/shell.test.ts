import { describe, expect, it, vi } from 'vitest';
import { DESKTOP_LIMITS, DesktopSetLanguageArgs, type DesktopDeepLink } from '@weave/shared';
import { badgeText, shouldRequestAttention, trayState } from './badge.js';
import { createTranslator, resolveShellLanguage } from './i18n.js';
import { guarded, type BridgeIpcError } from './ipc-guard.js';
import { isTrustedSender } from './navigation.js';
import {
  BADGE_RED,
  drawAppIcon,
  drawOverlayBadge,
  drawTrayIcon,
  encodePng,
  type Raster,
} from './icons.js';
import { DeepLinkQueue, decideClose, deepLinkFromArgv, scheduleUpdateChecks } from './lifecycle.js';
import { buildMenuTemplate, buildTrayMenuTemplate } from './menu.js';
import {
  applySettingsUpdate,
  parseStoredLanguage,
  parseStoredSettings,
  serializeSettings,
} from './settings.js';
import { restoreWindowState } from './window-state.js';
import { deflateSync, inflateSync } from 'node:zlib';
import type { MenuItemConstructorOptions } from 'electron';

const CH = '0193a1b2-0000-7000-8000-000000000001';
const MSG = '0193a1b2-0000-7000-8000-000000000002';
const t = createTranslator('ko');

describe('DESK-01 창 크기와 위치를 기억한다', () => {
  const main = { x: 0, y: 0, width: 1920, height: 1040 };
  it('저장한 위치·크기를 그대로', () => {
    expect(
      restoreWindowState({ x: 100, y: 50, width: 1200, height: 700, maximized: true }, [main]),
    ).toEqual({
      x: 100,
      y: 50,
      width: 1200,
      height: 700,
      maximized: true,
      fullScreen: false,
    });
  });
  it('떼어 낸 모니터 위에 있었으면 위치를 버린다', () => {
    const s = restoreWindowState({ x: 2500, y: 100, width: 1200, height: 700 }, [main]);
    expect(s.x).toBeUndefined();
    expect(s.width).toBe(1200);
  });
  it('최소 크기보다 작거나 화면보다 크면 맞춘다, 파일이 깨졌으면 기본값', () => {
    expect(restoreWindowState({ width: 100, height: 100 }, [main])).toMatchObject({
      width: DESKTOP_LIMITS.windowMinWidth,
      height: DESKTOP_LIMITS.windowMinHeight,
    });
    expect(restoreWindowState({ x: 0, y: 0, width: 5000, height: 5000 }, [main])).toMatchObject({
      width: 1920,
      height: 1040,
    });
    expect(restoreWindowState('garbage', [main])).toMatchObject({ width: 1280, height: 800 });
  });
});

describe('DESK-02 뱃지', () => {
  it('안 읽은 멘션 수, 0이면 없음, 99 넘으면 99+', () => {
    expect(badgeText(0)).toBe('');
    expect(badgeText(7)).toBe('7');
    expect(badgeText(99)).toBe('99');
    expect(badgeText(100)).toBe('99+');
    expect(badgeText(-1)).toBe('');
  });
  it('트레이 점은 멘션이나 안 읽은 메시지가 있을 때', () => {
    expect(trayState({ mentionCount: 0, hasUnread: false }).unreadDot).toBe(false);
    expect(trayState({ mentionCount: 0, hasUnread: true }).unreadDot).toBe(true);
    expect(trayState({ mentionCount: 120, hasUnread: false })).toEqual({
      unreadDot: true,
      mentionText: '99+',
    });
  });
  it('멘션이 오면 포커스가 없을 때만 깜빡이고, 설정으로 끈다', () => {
    expect(
      shouldRequestAttention({ kind: 'mention', windowFocused: false, flashOnMention: true }),
    ).toBe(true);
    expect(shouldRequestAttention({ kind: 'dm', windowFocused: false, flashOnMention: true })).toBe(
      true,
    );
    expect(
      shouldRequestAttention({ kind: 'mention', windowFocused: true, flashOnMention: true }),
    ).toBe(false);
    expect(
      shouldRequestAttention({ kind: 'mention', windowFocused: false, flashOnMention: false }),
    ).toBe(false);
    expect(
      shouldRequestAttention({ kind: 'message', windowFocused: false, flashOnMention: true }),
    ).toBe(false);
  });
  it('Windows 오버레이 뱃지는 빨간 원 위에 흰 숫자', () => {
    const r = drawOverlayBadge('99+', 16);
    const px = (x: number, y: number) => [
      ...r.data.subarray((y * 16 + x) * 4, (y * 16 + x) * 4 + 4),
    ];
    expect(px(8, 1)).toEqual([...BADGE_RED, 255]);
    const white = countColor(r, [255, 255, 255]);
    expect(white).toBeGreaterThan(20);
    expect(countColor(drawOverlayBadge('1', 16), [255, 255, 255])).toBeLessThan(white);
  });
});

describe('06 §6 아이콘 (임시 심볼)', () => {
  it('앱 아이콘: 가운데 CI 블루 둥근 사각형, 모서리는 투명, PNG로 인코딩된다', () => {
    const r = drawAppIcon(128);
    expect([...r.data.subarray(0, 4)]).toEqual([0, 0, 0, 0]);
    const edge = (20 * 128 + 64) * 4; // 본체 안쪽 위
    expect([...r.data.subarray(edge, edge + 4)]).toEqual([0, 119, 200, 255]);
    const png = encodePng(r, deflateSync);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(128);
    // IDAT를 풀면 (가로*4+1)*세로 바이트
    const idatLen = png.readUInt32BE(33);
    expect(inflateSync(png.subarray(41, 41 + idatLen)).length).toBe((128 * 4 + 1) * 128);
  });
  it('트레이: macOS 템플릿은 검정+알파만, 안 읽음이면 점', () => {
    const tpl = drawTrayIcon(16, { template: true, unread: false });
    for (let i = 0; i < tpl.data.length; i += 4)
      expect(tpl.data[i]! + tpl.data[i + 1]! + tpl.data[i + 2]!).toBe(0);
    const dot = drawTrayIcon(16, { template: false, unread: true });
    const p = (3 * 16 + 12) * 4; // (12, 3) 점 가운데
    expect([...dot.data.subarray(p, p + 3)]).toEqual([...BADGE_RED]);
  });
});

describe('DESK-03 트레이 / 자동 실행', () => {
  it('창을 닫으면 트레이에 남고, 설정을 끄거나 종료 중이면 닫는다', () => {
    expect(decideClose({ quitting: false, closeToTray: true })).toBe('hide');
    expect(decideClose({ quitting: false, closeToTray: false })).toBe('close');
    expect(decideClose({ quitting: true, closeToTray: true })).toBe('close');
  });
  it('트레이 메뉴: 열기, 방해금지 토글, 종료', () => {
    const open = vi.fn();
    const toggleDnd = vi.fn();
    const quit = vi.fn();
    const m = buildTrayMenuTemplate({ t, dndActive: true, open, toggleDnd, quit });
    expect(m.filter((i) => i.type !== 'separator').map((i) => i.label)).toEqual([
      '세아위브 열기',
      '방해금지',
      '종료',
    ]);
    expect(m.find((i) => i.id === 'dnd')).toMatchObject({ type: 'checkbox', checked: true });
    clickItem(m, 'dnd');
    clickItem(m, 'quit');
    expect(toggleDnd).toHaveBeenCalledOnce();
    expect(quit).toHaveBeenCalledOnce();
  });
  it('설정 기본값: 자동 실행 켬·트레이에 남기 켬, 깨진 파일은 기본값으로', () => {
    expect(parseStoredSettings(undefined)).toEqual({
      closeToTray: true,
      launchAtLogin: true,
      flashOnMention: true,
    });
    expect(parseStoredSettings({ launchAtLogin: false, closeToTray: 'no', evil: 1 })).toEqual({
      closeToTray: true,
      launchAtLogin: false,
      flashOnMention: true,
    });
    expect(applySettingsUpdate(parseStoredSettings(null), { closeToTray: false }).closeToTray).toBe(
      false,
    );
  });
});

describe('DESK-04 자동 업데이트 주기', () => {
  it('시작할 때 한 번, 이후 4시간마다', () => {
    vi.useFakeTimers();
    const check = vi.fn();
    const stop = scheduleUpdateChecks(check, DESKTOP_LIMITS.updateCheckIntervalMs);
    expect(check).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(4 * 60 * 60_000 - 1);
    expect(check).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(check).toHaveBeenCalledTimes(2);
    stop();
    vi.advanceTimersByTime(8 * 60 * 60_000);
    expect(check).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});

describe('DESK-05 딥링크 전달', () => {
  const link: DesktopDeepLink = {
    workspaceSlug: 'sae-a',
    channelId: CH,
    messageId: MSG,
    threadRootId: null,
  };
  it('Windows·Linux 실행 인자에서 딥링크를 찾는다', () => {
    expect(
      deepLinkFromArgv([
        'C:\\weave.exe',
        '--hidden',
        `saeaweave://workspace/sae-a/channel/${CH}/message/${MSG}`,
      ]),
    ).toEqual(link);
    expect(deepLinkFromArgv(['weave', 'saeaweave://evil'])).toBeNull();
    expect(deepLinkFromArgv(['weave'])).toBeNull();
  });
  it('앱이 꺼져 있을 때 온 링크는 웹이 구독하면 넘기고, 이후는 바로 보낸다', () => {
    const delivered: DesktopDeepLink[] = [];
    const q = new DeepLinkQueue((l) => delivered.push(l));
    q.push(link);
    expect(delivered).toEqual([]);
    expect(q.take()).toEqual(link);
    expect(q.take()).toBeNull();
    q.push({ ...link, messageId: null });
    expect(delivered).toHaveLength(1);
    q.reset(); // 페이지 새로 고침
    q.push(link);
    expect(delivered).toHaveLength(1);
    expect(q.take()).toEqual(link);
  });
});

describe('DESK-06 표준 메뉴와 단축키', () => {
  const handlers = { command: vi.fn(), back: vi.fn(), forward: vi.fn(), openInBrowser: vi.fn() };
  for (const platform of ['darwin', 'win32'] as const) {
    it(`${platform}: 편집·보기·창·도움말`, () => {
      const m = buildMenuTemplate({ platform, version: '0.1.0', devTools: false, t, handlers });
      const labels = m.map((i) => i.label);
      expect(labels).toEqual(expect.arrayContaining(['편집', '보기', '창', '도움말']));
      expect(labels[0]).toBe(platform === 'darwin' ? '세아위브' : '파일');
    });
  }
  it('확대·축소(Ctrl/Cmd + +/-/0), 뒤로·앞으로(Ctrl/Cmd + [ ]), 검색(Ctrl/Cmd + F)', () => {
    const m = buildMenuTemplate({
      platform: 'win32',
      version: '0.1.0',
      devTools: false,
      t,
      handlers,
    });
    const all = flatten(m);
    const acc = (pred: (i: MenuItemConstructorOptions) => boolean) =>
      all.filter(pred).map((i) => i.accelerator);
    expect(acc((i) => i.role === 'zoomIn')).toEqual(['CmdOrCtrl+Plus', 'CmdOrCtrl+=']);
    expect(acc((i) => i.role === 'zoomOut')).toEqual(['CmdOrCtrl+-']);
    expect(acc((i) => i.role === 'resetZoom')).toEqual(['CmdOrCtrl+0']);
    expect(acc((i) => i.id === 'back')).toEqual(['CmdOrCtrl+[']);
    expect(acc((i) => i.id === 'forward')).toEqual(['CmdOrCtrl+]']);
    expect(acc((i) => i.id === 'find')).toEqual(['CmdOrCtrl+F']);
    clickItem(all, 'find');
    clickItem(all, 'back');
    expect(handlers.command).toHaveBeenCalledWith('focus-search');
    expect(handlers.back).toHaveBeenCalledOnce();
    expect(all.some((i) => i.role === 'toggleDevTools')).toBe(false);
  });
  it('영어 OS는 영어 메뉴', () => {
    expect(createTranslator('en-US')('menu.edit')).toBe('Edit');
    expect(createTranslator('ko-KR')('menu.help.version', { version: '1.2.3' })).toBe('버전 1.2.3');
  });
});

describe('UX-07 셸 메뉴·트레이가 웹에서 고른 언어를 따른다', () => {
  const handlers = { command: vi.fn(), back: vi.fn(), forward: vi.fn(), openInBrowser: vi.fn() };
  const tray = (lang: 'ko' | 'en', dndActive: boolean) =>
    buildTrayMenuTemplate({
      t: createTranslator(lang),
      dndActive,
      open: vi.fn(),
      toggleDnd: vi.fn(),
      quit: vi.fn(),
    }).map((i) => i.label ?? i.type);
  const top = (lang: 'ko' | 'en', platform: 'darwin' | 'win32') =>
    buildMenuTemplate({
      platform,
      version: '1.2.3',
      devTools: false,
      t: createTranslator(lang),
      handlers,
    });

  it('UX-07 앱 메뉴 (macOS·Windows) 언어별', () => {
    expect(top('ko', 'win32').map((i) => i.label)).toEqual([
      '파일',
      '편집',
      '보기',
      '창',
      '도움말',
    ]);
    expect(top('en', 'win32').map((i) => i.label)).toEqual([
      'File',
      'Edit',
      'View',
      'Window',
      'Help',
    ]);
    expect(top('en', 'darwin')[0]!.label).toBe('Sae-A Weave');
    const en = flatten(top('en', 'darwin'));
    const label = (id: string) => en.find((i) => i.id === id)?.label;
    expect(label('preferences')).toBe('Settings…');
    expect(label('find')).toBe('Search');
    expect(en.find((i) => i.role === 'quit')?.label).toBe('Quit Sae-A Weave');
    expect(en.some((i) => i.label === 'Version 1.2.3')).toBe(true);
    // 언어를 바꿔도 단축키는 같다
    const acc = (m: MenuItemConstructorOptions[]) => flatten(m).map((i) => i.accelerator);
    expect(acc(top('en', 'win32'))).toEqual(acc(top('ko', 'win32')));
  });

  it('UX-07 트레이 메뉴와 툴팁 언어별', () => {
    expect(tray('ko', false)).toEqual(['세아위브 열기', '방해금지 (1시간)', 'separator', '종료']);
    expect(tray('en', false)).toEqual([
      'Open Sae-A Weave',
      'Do Not Disturb (1 hour)',
      'separator',
      'Quit',
    ]);
    expect(tray('en', true)[1]).toBe('Do Not Disturb');
    expect(createTranslator('en')('tray.tooltipMentions', { count: '99+' })).toBe(
      'Sae-A Weave · Mentions: 99+',
    );
    expect(createTranslator('en')('dialog.configError')).toMatch(/can't start/);
  });

  it('UX-07 setLanguage 전에는 OS 언어, 저장된 값이 있으면 그 언어', () => {
    expect(resolveShellLanguage(null, 'en-US')).toBe('en');
    expect(resolveShellLanguage(null, 'ko-KR')).toBe('ko');
    expect(resolveShellLanguage(null, 'ja-JP')).toBe('ko');
    expect(resolveShellLanguage('ko', 'en-US')).toBe('ko');
    expect(resolveShellLanguage('en', 'ko-KR')).toBe('en');
  });

  it('UX-07 마지막 언어를 settings.json에 저장하고, 잘못된 값은 무시한다', () => {
    const s = parseStoredSettings(undefined);
    const saved = serializeSettings(s, 'en');
    expect(parseStoredLanguage(saved)).toBe('en');
    expect(parseStoredSettings(saved)).toEqual(s); // getSettings에는 language가 섞이지 않는다
    expect(serializeSettings(s, null)).not.toHaveProperty('language');
    for (const bad of [
      undefined,
      null,
      {},
      { language: 'ja' },
      { language: 'EN' },
      { language: 1 },
    ])
      expect(parseStoredLanguage(bad)).toBeNull();
  });

  it('UX-07 setLanguage IPC: 잘못된 인자·웹 앱이 아닌 프레임은 거부한다', () => {
    const WEB = 'https://weave.sae-a.com';
    const fn = vi.fn();
    const h = guarded(DesktopSetLanguageArgs, (e) => isTrustedSender(e.senderFrame, WEB), fn);
    const top = { senderFrame: { url: `${WEB}/w/1`, isMainFrame: true } };
    const err = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as BridgeIpcError).code;
      }
      return 'ok';
    };
    for (const bad of [
      { language: 'ja' },
      { language: 'EN' },
      { language: null },
      {},
      'en',
      undefined,
      { language: 'en', extra: 1 },
    ])
      expect(err(() => h(top, bad))).toBe('INVALID_ARGS');
    expect(
      err(() => h({ senderFrame: { url: `${WEB}/`, isMainFrame: false } }, { language: 'en' })),
    ).toBe('UNTRUSTED_SENDER');
    expect(
      err(() =>
        h({ senderFrame: { url: 'https://evil.test/', isMainFrame: true } }, { language: 'en' }),
      ),
    ).toBe('UNTRUSTED_SENDER');
    expect(fn).not.toHaveBeenCalled();
    h(top, { language: 'en' });
    expect(fn).toHaveBeenCalledWith({ language: 'en' });
  });
});

function flatten(items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return items.flatMap((i) => [i, ...(Array.isArray(i.submenu) ? flatten(i.submenu) : [])]);
}
function clickItem(items: MenuItemConstructorOptions[], id: string) {
  const click = flatten(items).find((i) => i.id === id)?.click as unknown as
    (() => void) | undefined;
  if (!click) throw new Error(`no item ${id}`);
  click();
}
function countColor(r: Raster, rgb: readonly number[]): number {
  let n = 0;
  for (let i = 0; i < r.data.length; i += 4)
    if (
      r.data[i] === rgb[0] &&
      r.data[i + 1] === rgb[1] &&
      r.data[i + 2] === rgb[2] &&
      r.data[i + 3] === 255
    )
      n++;
  return n;
}
