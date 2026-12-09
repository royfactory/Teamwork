import { EventEmitter } from 'node:events';
import { deflateSync } from 'node:zlib';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  app,
  dialog,
  ipcMain,
  nativeImage,
  screen,
  session,
  shell,
  type IpcMainInvokeEvent,
  type NativeImage,
} from 'electron';
import { z } from 'zod';
import {
  DESKTOP_APP_ID,
  DESKTOP_DEEPLINK_SCHEME,
  DESKTOP_IPC,
  DESKTOP_LIMITS,
  DesktopBadgeArgs,
  DesktopDndStateArgs,
  DesktopSetLanguageArgs,
  DesktopShowNotificationArgs,
  UpdateDesktopSettingsArgs,
  parseDesktopDeepLink,
  type DesktopCommand,
  type DesktopDeepLink,
  type DesktopInfo,
  type DesktopLanguage,
  type DesktopNotificationTarget,
  type DesktopPlatform,
  type DesktopSettings,
} from '@weave/shared';
import { badgeText, shouldRequestAttention, trayState } from './badge.js';
import { redactUrl, resolveConfig, type ConfigKey, type ShellConfig } from './config.js';
import { denyDevicePermission, denyDeviceSelection } from './devices.js';
import { createTranslator, resolveShellLanguage } from './i18n.js';
import { drawAppIcon, drawOverlayBadge, drawTrayIcon, encodePng, type Raster } from './icons.js';
import { guarded, type SenderInfo } from './ipc-guard.js';
import { DeepLinkQueue, HIDDEN_ARG, decideClose, deepLinkFromArgv } from './lifecycle.js';
import { buildMenuTemplate, buildTrayMenuTemplate } from './menu.js';
import { isTrustedSender } from './navigation.js';
import { guardContents } from './contents-guard.js';
import { isPermissionAllowed } from './permissions.js';
import {
  applySettingsUpdate,
  parseStoredLanguage,
  parseStoredSettings,
  serializeSettings,
} from './settings.js';
import { startUpdater, type Updater } from './updater.js';
import { restoreWindowState, type WindowState } from './window-state.js';

// 세아위브 데스크톱 셸 main 프로세스 (DESK-01~06). 호스팅된 웹 앱을 로드하는 얇은 셸이다(ADR-05)

declare const __WEAVE_BUILD_CONFIG__: Partial<Record<ConfigKey, string>>;

const E2E = process.env.WEAVE_DESKTOP_E2E === '1' && !app.isPackaged;
// E2E는 사용자 데이터를 건드리지 않게 따로 둔다
if (process.env.WEAVE_DESKTOP_USER_DATA && !app.isPackaged)
  app.setPath('userData', process.env.WEAVE_DESKTOP_USER_DATA);
/** userData/settings.json. 없거나 깨졌으면 undefined */
function readStoredSettingsFile(): unknown {
  try {
    return JSON.parse(readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8'));
  } catch {
    return undefined;
  }
}
// 설정이 잘못된 설치 파일(웹 origin 없음, https 아님)은 시작하지 않는다 (DESK-01)
let config: ShellConfig;
try {
  config = resolveConfig({
    built: typeof __WEAVE_BUILD_CONFIG__ === 'undefined' ? {} : __WEAVE_BUILD_CONFIG__,
    env: process.env,
    packaged: app.isPackaged,
  });
} catch (err) {
  // ready 전이라 OS 언어를 모를 수 있다 → 저장된 셸 언어, 없으면 한국어 (UX-07)
  const t0 = createTranslator(
    resolveShellLanguage(parseStoredLanguage(readStoredSettingsFile()), ''),
  );
  dialog.showErrorBox(t0('app.name'), `${t0('dialog.configError')}\n${(err as Error).message}`);
  app.exit(1);
  throw err;
}
const policy = {
  webOrigin: config.webOrigin,
  authOrigins: config.authOrigins,
  storageOrigins: config.storageOrigins,
};
const platform = (
  ['darwin', 'win32'].includes(process.platform) ? process.platform : 'linux'
) as DesktopPlatform;
const log = (msg: string, err?: unknown) => console.log(`[weave-desktop] ${msg}`, err ?? '');

app.setAppUserModelId(DESKTOP_APP_ID); // Windows 알림·작업표시줄 묶음

// ── 단일 인스턴스 (DESK-05: 두 번째 실행은 딥링크만 넘기고 끝난다) ─────────
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  main();
}

function main() {
  let win: BrowserWindow | null = null;
  let tray: Tray | null = null;
  let quitting = false;
  let dndActive = false;
  let badge: DesktopBadgeArgs = { mentionCount: 0, hasUnread: false };
  let updater: Updater | null = null;
  let lastTrayTooltip = '';
  // app.getLocale()은 ready 뒤에만 OS 언어를 돌려준다 → ready에서 다시 만든다
  let t = createTranslator('ko');
  type OsNotification = Pick<Notification, 'on' | 'show' | 'close'> & EventEmitter;
  const notifications = new Map<string, OsNotification>();
  // 알림 서버가 없는 헤드리스 Linux(E2E)에서는 클릭만 흉내 낼 수 있는 대역을 쓴다
  const notificationsSupported = () => Notification.isSupported() || E2E;
  const createNotification = (o: Electron.NotificationConstructorOptions): OsNotification =>
    Notification.isSupported()
      ? new Notification(o)
      : (Object.assign(new EventEmitter(), { show() {}, close() {} }) as unknown as OsNotification);
  const externalOpened: string[] = [];
  /** 기본 브라우저로 연다. E2E에서는 실제로 열지 않고 기록만 한다 */
  const openExternal = (url: string) => {
    if (E2E) externalOpened.push(url);
    else void shell.openExternal(url);
  };
  const deepLinks = new DeepLinkQueue((l) => send(DESKTOP_IPC.onDeepLink, l));

  // ── 저장 파일 ─────────────────────────────────────────
  const file = (name: string) => path.join(app.getPath('userData'), name);
  const readJson = (name: string): unknown => {
    try {
      return JSON.parse(readFileSync(file(name), 'utf8'));
    } catch {
      return undefined;
    }
  };
  const writeJson = (name: string, v: unknown) => {
    try {
      mkdirSync(app.getPath('userData'), { recursive: true });
      writeFileSync(`${file(name)}.tmp`, JSON.stringify(v, null, 2));
      renameSync(`${file(name)}.tmp`, file(name));
    } catch (err) {
      log(`${name} 저장 실패`, err);
    }
  };
  const storedSettings = readStoredSettingsFile();
  let settings: DesktopSettings = parseStoredSettings(storedSettings);
  // UX-07 웹이 setLanguage로 알려 준 마지막 언어. null이면 OS 언어를 따른다
  let language: DesktopLanguage | null = parseStoredLanguage(storedSettings);
  t = createTranslator(resolveShellLanguage(language, ''));

  // ── 딥링크 등록 (DESK-05) ──────────────────────────────
  if (!E2E) {
    if (process.defaultApp && process.argv[1])
      app.setAsDefaultProtocolClient(DESKTOP_DEEPLINK_SCHEME, process.execPath, [
        path.resolve(process.argv[1]),
      ]);
    else app.setAsDefaultProtocolClient(DESKTOP_DEEPLINK_SCHEME);
  }
  const openDeepLink = (link: DesktopDeepLink | null) => {
    if (!link) return;
    showWindow();
    deepLinks.push(link);
  };
  // macOS: 앱이 꺼져 있을 때도 ready 전에 온다 → 대기열에 넣었다가 웹이 구독하면 넘긴다
  app.on('open-url', (e, url) => {
    e.preventDefault();
    openDeepLink(parseDesktopDeepLink(url));
  });
  app.on('second-instance', (_e, argv) => {
    showWindow();
    openDeepLink(deepLinkFromArgv(argv));
  });
  const coldStartLink = deepLinkFromArgv(process.argv);
  if (coldStartLink) deepLinks.push(coldStartLink);

  // ── 창 (DESK-01) ──────────────────────────────────────
  function send(channel: string, payload: unknown) {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  }

  function showWindow() {
    if (!win || win.isDestroyed()) {
      if (app.isReady()) createWindow(true);
      return;
    }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  function createWindow(show: boolean) {
    const state = restoreWindowState(
      readJson('window-state.json'),
      screen.getAllDisplays().map((d) => d.workArea),
    );
    win = new BrowserWindow({
      ...(state.x !== undefined ? { x: state.x, y: state.y } : {}),
      width: state.width,
      height: state.height,
      minWidth: DESKTOP_LIMITS.windowMinWidth,
      minHeight: DESKTOP_LIMITS.windowMinHeight,
      show: false,
      title: t('app.name'),
      icon: platform === 'linux' ? image(drawAppIcon(256)) : undefined,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        spellcheck: true,
        additionalArguments: [
          `--weave-web-origin=${config.webOrigin}`,
          `--weave-version=${app.getVersion()}`,
          `--weave-platform=${platform}`,
        ],
      },
    });
    const w = win;
    if (state.maximized) w.maximize();
    if (state.fullScreen) w.setFullScreen(true);
    w.once('ready-to-show', () => {
      if (show) w.show();
    });

    let saveTimer: NodeJS.Timeout | undefined;
    const saveState = () => {
      if (w.isDestroyed()) return;
      const b = w.getNormalBounds();
      const s: WindowState = {
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        maximized: w.isMaximized(),
        fullScreen: w.isFullScreen(),
      };
      writeJson('window-state.json', s);
    };
    const saveSoon = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(saveState, 500);
    };
    w.on('resize', saveSoon);
    w.on('move', saveSoon);
    w.on('maximize', saveSoon);
    w.on('unmaximize', saveSoon);
    w.on('enter-full-screen', saveSoon);
    w.on('leave-full-screen', saveSoon);

    // DESK-03 닫으면 트레이에 남는다
    w.on('close', (e) => {
      clearTimeout(saveTimer);
      saveState();
      if (decideClose({ quitting, closeToTray: settings.closeToTray }) === 'hide') {
        e.preventDefault();
        if (w.isFullScreen()) {
          w.once('leave-full-screen', () => w.hide());
          w.setFullScreen(false);
        } else w.hide();
      }
    });
    w.on('closed', () => {
      if (win === w) win = null;
    });
    w.on('focus', () => {
      w.flashFrame(false);
    });

    // 페이지를 새로 읽으면 딥링크 구독도 다시 받는다
    w.webContents.on('did-start-navigation', (d) => {
      if (d.isMainFrame && !d.isSameDocument) deepLinks.reset();
    });
    w.webContents.on('did-finish-load', () => {
      if (updater?.ready) send(DESKTOP_IPC.onUpdateReady, updater.ready);
    });
    // 서버에 닿지 않으면 잠시 뒤 다시 읽는다 (5초 → 최대 30초)
    let retry = 0;
    w.webContents.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3 /* ERR_ABORTED */) return;
      const delay = Math.min(5_000 * 2 ** retry++, 30_000);
      log(`로드 실패 ${code} ${redactUrl(url)}, ${delay}ms 뒤 다시 시도`);
      setTimeout(() => {
        if (!w.isDestroyed()) void w.loadURL(config.startUrl);
      }, delay);
    });
    w.webContents.on('did-navigate', () => {
      retry = 0;
    });

    void w.loadURL(config.startUrl);
  }

  // ── 이동·새 창·권한 (DESK-01 보안) ──────────────────────
  // 메인 창은 기존 규칙, 그 밖의 webContents는 새 창 거부·웹/저장소 origin만 (contents-guard.ts)
  app.on('web-contents-created', (_e, contents) =>
    guardContents(contents, {
      policy,
      isMain: (id) => !!win && !win.isDestroyed() && win.webContents.id === id,
      openExternal,
      loadInMain: (url) => {
        if (win && !win.isDestroyed()) void win.loadURL(url);
      },
      log,
    }),
  );

  // ── 아이콘 ────────────────────────────────────────────
  function image(r1: Raster, r2?: Raster): NativeImage {
    const img = nativeImage.createFromBuffer(encodePng(r1, deflateSync), { scaleFactor: 1 });
    if (r2) img.addRepresentation({ scaleFactor: 2, buffer: encodePng(r2, deflateSync) });
    return img;
  }
  function trayImage(unread: boolean): NativeImage {
    const template = platform === 'darwin';
    const img = image(
      drawTrayIcon(16, { template, unread }),
      drawTrayIcon(32, { template, unread }),
    );
    if (template) img.setTemplateImage(true);
    return img;
  }

  // ── 트레이 (DESK-03) ──────────────────────────────────
  function refreshTray() {
    if (!tray) return;
    const s = trayState(badge);
    tray.setImage(trayImage(s.unreadDot));
    lastTrayTooltip = s.mentionText
      ? t('tray.tooltipMentions', { count: s.mentionText })
      : t('tray.tooltip');
    tray.setToolTip(lastTrayTooltip);
    tray.setContextMenu(
      Menu.buildFromTemplate(
        buildTrayMenuTemplate({
          t,
          dndActive,
          open: showWindow,
          toggleDnd: () => {
            command('toggle-dnd');
            // 체크 표시는 웹이 서버 결과로 setDndState를 부를 때 바뀐다
            refreshTray();
          },
          quit: () => {
            quitting = true;
            app.quit();
          },
        }),
      ),
    );
  }
  function command(c: DesktopCommand) {
    send(DESKTOP_IPC.onCommand, c);
  }

  // ── 뱃지 (DESK-02) ────────────────────────────────────
  function applyBadge() {
    const text = badgeText(badge.mentionCount);
    if (platform === 'darwin') app.dock?.setBadge(text);
    else if (platform === 'linux') app.setBadgeCount(text ? badge.mentionCount : 0);
    else if (win && !win.isDestroyed())
      win.setOverlayIcon(
        text ? image(drawOverlayBadge(text, 16), drawOverlayBadge(text, 32)) : null,
        text ? t('tray.tooltipMentions', { count: text }) : '',
      );
    refreshTray();
  }

  // ── 알림 (DESK-02, NOTI-04) ───────────────────────────
  function showNotification(a: DesktopShowNotificationArgs) {
    if (!notificationsSupported()) return;
    notifications.get(a.tag)?.close();
    const n = createNotification({
      title: a.title,
      body: a.body,
      silent: a.silent,
      ...(platform === 'win32' ? { icon: image(drawAppIcon(64)) } : {}),
    });
    notifications.set(a.tag, n);
    const forget = () => {
      if (notifications.get(a.tag) === n) notifications.delete(a.tag);
    };
    n.on('click', () => {
      forget();
      openNotificationTarget(a.target);
    });
    n.on('close', forget);
    n.show();
    if (
      shouldRequestAttention({
        kind: a.kind,
        windowFocused: !!win && !win.isDestroyed() && win.isFocused(),
        flashOnMention: settings.flashOnMention,
      })
    ) {
      if (platform === 'darwin') app.dock?.bounce('informational');
      else win?.flashFrame(true);
    }
  }
  function openNotificationTarget(target: DesktopNotificationTarget) {
    showWindow();
    send(DESKTOP_IPC.onNotificationClick, target);
  }

  // ── 언어 (UX-07) ──────────────────────────────────────
  function setLanguage(next: DesktopLanguage) {
    if (next === language) return;
    language = next;
    writeJson('settings.json', serializeSettings(settings, language));
    t = createTranslator(next);
    if (!app.isReady()) return; // ready에서 메뉴를 그린다
    applyAppMenu();
    applyBadge(); // 트레이 메뉴·툴팁, Windows 뱃지 설명
  }
  function applyAppMenu() {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        buildMenuTemplate({
          platform: process.platform,
          version: app.getVersion(),
          devTools: !app.isPackaged,
          t,
          handlers: {
            command: (c) => {
              showWindow();
              command(c);
            },
            back: () => win?.webContents.navigationHistory.goBack(),
            forward: () => win?.webContents.navigationHistory.goForward(),
            openInBrowser: () => openExternal(config.startUrl),
          },
        }),
      ),
    );
  }

  // ── 설정 · 자동 실행 (DESK-03) ─────────────────────────
  function applyLoginItem() {
    // 개발 실행(electron .)을 로그인 항목에 넣지 않는다. Linux는 Electron이 지원하지 않는다
    if (!app.isPackaged || platform === 'linux') return;
    app.setLoginItemSettings({ openAtLogin: settings.launchAtLogin, args: [HIDDEN_ARG] });
  }
  function updateSettings(patch: UpdateDesktopSettingsArgs): DesktopSettings {
    settings = applySettingsUpdate(settings, patch);
    writeJson('settings.json', serializeSettings(settings, language));
    if (patch.launchAtLogin !== undefined) applyLoginItem();
    return settings;
  }

  // ── 브리지 IPC: 웹 앱 최상위 프레임만, 인자는 Zod로 검증 ─────────
  const senderInfo = (e: IpcMainInvokeEvent): SenderInfo => {
    try {
      const f = e.senderFrame;
      return { senderFrame: f ? { url: f.url, isMainFrame: f.parent === null } : null };
    } catch {
      return { senderFrame: null }; // 프레임이 이미 사라졌다
    }
  };
  const trusted = (e: SenderInfo) => isTrustedSender(e.senderFrame, config.webOrigin);
  const handle = <S extends z.ZodType>(
    channel: string,
    schema: S,
    fn: (a: z.output<S>) => unknown,
  ) => {
    const h = guarded(schema, trusted, fn);
    ipcMain.handle(channel, (e: IpcMainInvokeEvent, raw: unknown) => h(senderInfo(e), raw));
  };
  const NoArgs = z.undefined();
  handle(DESKTOP_IPC.getInfo, NoArgs, (): DesktopInfo => ({
    version: app.getVersion(),
    platform,
    notifyPermission: notificationsSupported() ? 'granted' : 'denied',
  }));
  handle(DESKTOP_IPC.showNotification, DesktopShowNotificationArgs, (a) => {
    showNotification(a);
  });
  handle(DESKTOP_IPC.setBadge, DesktopBadgeArgs, (a) => {
    badge = a;
    applyBadge();
  });
  handle(DESKTOP_IPC.setDndState, DesktopDndStateArgs, (a) => {
    dndActive = a.active;
    refreshTray();
  });
  handle(DESKTOP_IPC.getSettings, NoArgs, () => settings);
  handle(DESKTOP_IPC.updateSettings, UpdateDesktopSettingsArgs, updateSettings);
  handle(DESKTOP_IPC.setLanguage, DesktopSetLanguageArgs, (a) => {
    setLanguage(a.language);
  });
  handle(DESKTOP_IPC.takeDeepLink, NoArgs, () => deepLinks.take());
  handle(DESKTOP_IPC.restartToUpdate, NoArgs, () => {
    quitting = true;
    if (!updater?.restartToUpdate()) quitting = false;
  });

  // ── 시작 ──────────────────────────────────────────────
  app.on('before-quit', () => {
    quitting = true;
  });
  app.on('window-all-closed', () => {
    if (!settings.closeToTray) app.quit();
  });
  app.on('activate', showWindow); // macOS 독 아이콘 클릭

  void app.whenReady().then(() => {
    t = createTranslator(resolveShellLanguage(language, app.getLocale()));
    // 권한 요청은 기본 거부 (permissions.ts)
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb, details) =>
      cb(isPermissionAllowed(permission, details.requestingUrl, config.webOrigin)),
    );
    session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) =>
      isPermissionAllowed(permission, requestingOrigin, config.webOrigin),
    );
    // Bluetooth·HID·Serial·USB 장치는 언제나 거부 (devices.ts)
    session.defaultSession.setDevicePermissionHandler(denyDevicePermission);
    denyDeviceSelection({ session: session.defaultSession });

    applyAppMenu();

    tray = new Tray(trayImage(false));
    tray.on('click', () => {
      if (platform !== 'darwin') showWindow();
    });
    refreshTray();

    if (platform === 'darwin') app.dock?.setIcon(image(drawAppIcon(512)));
    applyLoginItem();

    const startHidden =
      process.argv.includes(HIDDEN_ARG) ||
      (platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin);
    createWindow(!startHidden || coldStartLink !== null);

    updater = startUpdater({
      feedUrl: config.updateFeed,
      packaged: app.isPackaged,
      platform: process.platform,
      onReady: (info) => send(DESKTOP_IPC.onUpdateReady, info),
      log,
    });

    if (E2E) installE2EHooks();
  });

  // ── E2E 전용 (패키징하지 않은 실행 + WEAVE_DESKTOP_E2E=1일 때만) ─────────
  function installE2EHooks() {
    (globalThis as Record<string, unknown>).__weaveE2E = {
      config,
      settings: () => settings,
      language: () => language,
      /** 지금 그려진 앱 메뉴 맨 위 항목과 트레이 툴팁 (UX-07) */
      menuLabels: () => Menu.getApplicationMenu()?.items.map((i) => i.label) ?? [],
      trayTooltip: () => lastTrayTooltip,
      badge: () => ({ ...badge, text: badgeText(badge.mentionCount), dndActive }),
      notificationTags: () => [...notifications.keys()],
      /** OS 알림 클릭을 흉내 낸다 (헤드리스에서는 알림 센터를 누를 수 없다) */
      clickNotification: (tag: string) => {
        const n = notifications.get(tag);
        if (!n) return false;
        n.emit('click');
        return true;
      },
      openDeepLinkUrl: (url: string) => openDeepLink(parseDesktopDeepLink(url)),
      command,
      externalOpened: () => [...externalOpened],
    };
  }
}
