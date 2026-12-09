import type { MenuItemConstructorOptions } from 'electron';
import type { DesktopCommand } from '@weave/shared';
import type { Translate } from './i18n.js';

// DESK-06 데스크톱 표준 메뉴(편집, 보기, 창, 도움말)와 단축키. Electron 객체 없이 템플릿만 만든다(테스트용)

export interface MenuHandlers {
  command(c: DesktopCommand): void;
  back(): void;
  forward(): void;
  openInBrowser(): void;
}

export interface MenuOptions {
  platform: NodeJS.Platform;
  version: string;
  devTools: boolean;
  t: Translate;
  handlers: MenuHandlers;
}

export function buildMenuTemplate(o: MenuOptions): MenuItemConstructorOptions[] {
  const { t, handlers: h } = o;
  const mac = o.platform === 'darwin';
  const sep: MenuItemConstructorOptions = { type: 'separator' };
  const preferences: MenuItemConstructorOptions = {
    id: 'preferences',
    label: t('menu.app.preferences'),
    accelerator: 'CmdOrCtrl+,',
    click: () => h.command('open-preferences'),
  };

  const appMenu: MenuItemConstructorOptions[] = mac
    ? [
        {
          label: t('app.name'),
          submenu: [
            { role: 'about', label: t('menu.app.about') },
            sep,
            preferences,
            sep,
            { role: 'hide', label: t('menu.app.hide') },
            { role: 'hideOthers', label: t('menu.app.hideOthers') },
            { role: 'unhide', label: t('menu.app.unhide') },
            sep,
            { role: 'quit', label: t('menu.app.quit') },
          ],
        },
      ]
    : [
        {
          label: t('menu.file'),
          submenu: [preferences, sep, { role: 'quit', label: t('tray.quit') }],
        },
      ];

  return [
    ...appMenu,
    {
      id: 'edit',
      label: t('menu.edit'),
      submenu: [
        { role: 'undo', label: t('menu.edit.undo') },
        { role: 'redo', label: t('menu.edit.redo') },
        sep,
        { role: 'cut', label: t('menu.edit.cut') },
        { role: 'copy', label: t('menu.edit.copy') },
        { role: 'paste', label: t('menu.edit.paste') },
        { role: 'pasteAndMatchStyle', label: t('menu.edit.pasteAndMatchStyle') },
        { role: 'selectAll', label: t('menu.edit.selectAll') },
        sep,
        // SRCH-01 데스크톱 검색 단축키. 웹 Ctrl/Cmd+Shift+F는 웹이 그대로 처리한다
        {
          id: 'find',
          label: t('menu.edit.find'),
          accelerator: 'CmdOrCtrl+F',
          click: () => h.command('focus-search'),
        },
      ],
    },
    {
      id: 'view',
      label: t('menu.view'),
      submenu: [
        { id: 'back', label: t('menu.view.back'), accelerator: 'CmdOrCtrl+[', click: h.back },
        {
          id: 'forward',
          label: t('menu.view.forward'),
          accelerator: 'CmdOrCtrl+]',
          click: h.forward,
        },
        sep,
        { role: 'reload', label: t('menu.view.reload') },
        ...(o.devTools
          ? [{ role: 'toggleDevTools', label: t('menu.view.devTools') } as const]
          : []),
        sep,
        { role: 'resetZoom', label: t('menu.view.resetZoom'), accelerator: 'CmdOrCtrl+0' },
        { role: 'zoomIn', label: t('menu.view.zoomIn'), accelerator: 'CmdOrCtrl+Plus' },
        // `+`는 대부분 자판에서 Shift가 필요하다 → Ctrl/Cmd+= 도 확대 (메뉴에는 보이지 않는다)
        {
          role: 'zoomIn',
          label: t('menu.view.zoomIn'),
          accelerator: 'CmdOrCtrl+=',
          visible: false,
          acceleratorWorksWhenHidden: true,
        },
        { role: 'zoomOut', label: t('menu.view.zoomOut'), accelerator: 'CmdOrCtrl+-' },
        sep,
        { role: 'togglefullscreen', label: t('menu.view.fullscreen') },
      ],
    },
    {
      id: 'window',
      role: 'windowMenu',
      label: t('menu.window'),
      submenu: [
        { role: 'minimize', label: t('menu.window.minimize') },
        ...(mac
          ? ([
              { role: 'zoom', label: t('menu.window.zoom') },
              sep,
              { role: 'front', label: t('menu.window.front') },
            ] as const)
          : []),
        { role: 'close', label: t('menu.window.close') },
      ],
    },
    {
      id: 'help',
      role: 'help',
      label: t('menu.help'),
      submenu: [
        { label: t('menu.help.openWeb'), click: h.openInBrowser },
        sep,
        { label: t('menu.help.version', { version: o.version }), enabled: false },
      ],
    },
  ];
}

export interface TrayMenuOptions {
  t: Translate;
  dndActive: boolean;
  open(): void;
  toggleDnd(): void;
  quit(): void;
}

/** DESK-03 트레이 메뉴: 열기, 방해금지 토글, 종료 */
export function buildTrayMenuTemplate(o: TrayMenuOptions): MenuItemConstructorOptions[] {
  return [
    { id: 'open', label: o.t('tray.open'), click: o.open },
    {
      id: 'dnd',
      // 꺼져 있을 때 누르면 1시간 방해금지를 켠다(웹이 처리). 켜져 있으면 끈다
      label: o.t(o.dndActive ? 'tray.dnd' : 'tray.dndOneHour'),
      type: 'checkbox',
      checked: o.dndActive,
      click: o.toggleDnd,
    },
    { type: 'separator' },
    { id: 'quit', label: o.t('tray.quit'), click: o.quit },
  ];
}
