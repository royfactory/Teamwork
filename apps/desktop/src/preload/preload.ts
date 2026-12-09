import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { DESKTOP_IPC } from '@weave/shared/desktop/ipc';
import type {
  DesktopCommand,
  DesktopDeepLink,
  DesktopNotificationTarget,
  DesktopPlatform,
  DesktopUpdateReady,
  WeaveDesktopBridge,
} from '@weave/shared';

// window.weaveDesktop (04 §3.2). 필요한 함수만 노출한다 — ipcRenderer나 범용 invoke(channel)은 내보내지 않는다.
// 인자 검증은 main이 한다(여기서 검증해도 렌더러가 우회할 수 있다).
// 웹 앱 origin이 아닌 페이지(로그인 IdP 등)에는 브리지를 노출하지 않는다

function arg(name: string): string {
  const prefix = `--weave-${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length) ?? '';
}

const webOrigin = arg('web-origin');
const version = arg('version');
const platform = arg('platform') as DesktopPlatform;

function subscribe<T>(channel: string, cb: (v: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, v: T) => cb(v);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const bridge: WeaveDesktopBridge = {
  version,
  platform,
  getInfo: () => ipcRenderer.invoke(DESKTOP_IPC.getInfo),
  showNotification: (a) => ipcRenderer.invoke(DESKTOP_IPC.showNotification, a),
  setBadge: (a) => ipcRenderer.invoke(DESKTOP_IPC.setBadge, a),
  setDndState: (a) => ipcRenderer.invoke(DESKTOP_IPC.setDndState, a),
  getSettings: () => ipcRenderer.invoke(DESKTOP_IPC.getSettings),
  updateSettings: (a) => ipcRenderer.invoke(DESKTOP_IPC.updateSettings, a),
  setLanguage: (a) => ipcRenderer.invoke(DESKTOP_IPC.setLanguage, a),
  restartToUpdate: () => ipcRenderer.invoke(DESKTOP_IPC.restartToUpdate),
  onNotificationClick: (cb) =>
    subscribe<DesktopNotificationTarget>(DESKTOP_IPC.onNotificationClick, cb),
  onDeepLink: (cb) => {
    const off = subscribe<DesktopDeepLink>(DESKTOP_IPC.onDeepLink, cb);
    // 앱이 꺼져 있을 때 열린 딥링크: 구독하는 순간 한 번 받는다 (DESK-05)
    void ipcRenderer.invoke(DESKTOP_IPC.takeDeepLink).then((l: DesktopDeepLink | null) => {
      if (l) cb(l);
    });
    return off;
  },
  onCommand: (cb) => subscribe<DesktopCommand>(DESKTOP_IPC.onCommand, cb),
  onUpdateReady: (cb) => subscribe<DesktopUpdateReady>(DESKTOP_IPC.onUpdateReady, cb),
};

if (webOrigin !== '' && location.origin === webOrigin) {
  contextBridge.exposeInMainWorld('weaveDesktop', Object.freeze(bridge));
}
