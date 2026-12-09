import { redactUrl } from './config.js';
import { denyDeviceSelection } from './devices.js';
import {
  decideFrameNavigation,
  decideGuestNavigation,
  decideNavigation,
  decideWindowOpen,
  type NavigationPolicy,
} from './navigation.js';

// DESK-01 모든 webContents에 거는 이동·새 창 규칙 (app.on('web-contents-created')).
// - 메인 창: 허용 origin은 창 안, 밖은 기본 브라우저(최상위 프레임 요청만), iframe은 웹·저장소 origin(+내장 PDF 뷰어)
// - 그 밖의 webContents(PDF 뷰어·iframe 게스트 등): 새 창은 언제나 거부, 이동은 웹·저장소 origin만. 기본 브라우저로도 넘기지 않는다
//   (Electron 45.6.1의 PDF 뷰어는 메인 창 안의 프레임이라 여기 걸리지 않는다 — 확인함. 앞으로 생길 게스트를 위한 방어)
// 메인 창인지는 이벤트 때 판단한다(web-contents-created는 BrowserWindow 생성자 안에서 불려 그때는 아직 모른다)

interface NavEvent {
  url: string;
  isMainFrame?: boolean;
  preventDefault(): void;
}
type Handler = (e: NavEvent) => void;

export interface GuardedContents {
  id: number;
  on(event: 'will-navigate' | 'will-redirect' | 'will-frame-navigate', l: Handler): unknown;
  on(event: 'will-attach-webview', l: (e: { preventDefault(): void }) => void): unknown;
  setWindowOpenHandler(
    h: (d: { url: string; referrer: { url: string } }) => { action: 'deny' },
  ): void;
}

export interface GuardDeps {
  policy: NavigationPolicy;
  /** 이 webContents가 지금 메인 창의 것인지 */
  isMain(id: number): boolean;
  openExternal(url: string): void;
  /** 웹 앱 안 주소의 새 창 요청을 메인 창에서 연다 */
  loadInMain(url: string): void;
  log(msg: string): void;
}

export function guardContents(contents: GuardedContents, d: GuardDeps): void {
  const main = () => d.isMain(contents.id);
  const onNav: Handler = (e) => {
    if (!main()) {
      if (decideGuestNavigation(e.url, d.policy) === 'block') {
        d.log(`게스트 이동 막음 ${redactUrl(e.url)}`);
        e.preventDefault();
      }
      return;
    }
    if (e.isMainFrame === false) return; // iframe은 will-frame-navigate가 맡는다
    const r = decideNavigation(e.url, d.policy);
    if (r === 'allow') return;
    e.preventDefault();
    if (r === 'external') d.openExternal(e.url);
  };
  contents.on('will-navigate', onNav);
  contents.on('will-redirect', onNav);
  contents.on('will-frame-navigate', (e) => {
    if (e.isMainFrame || !main()) return; // 게스트의 최상위 이동은 위 onNav
    if (decideFrameNavigation(e.url, d.policy) === 'block') {
      d.log(`iframe 이동 막음 ${redactUrl(e.url)}`);
      e.preventDefault();
    }
  });
  contents.on('will-attach-webview', (e) => e.preventDefault());
  denyDeviceSelection({ webContents: contents as never });
  contents.setWindowOpenHandler(({ url, referrer }) => {
    if (!main()) {
      d.log(`게스트 새 창 막음 ${redactUrl(url)}`);
      return { action: 'deny' };
    }
    const r = decideWindowOpen(url, d.policy, referrer.url);
    if (r === 'allow') d.loadInMain(url);
    else if (r === 'external') d.openExternal(url);
    return { action: 'deny' };
  });
}
