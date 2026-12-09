import { autoUpdater } from 'electron-updater';
import { DESKTOP_LIMITS, type DesktopUpdateReady } from '@weave/shared';
import { scheduleUpdateChecks, updatesEnabled } from './lifecycle.js';

// DESK-04 자동 업데이트. 피드는 generic(정적 서버)이고 주소는 WEAVE_DESKTOP_UPDATE_FEED로 가정한다
// (개발: 로컬 정적 서버, 운영: 사내 배포 서버). 실제 배포 서버 연결은 아직 없다(02 §5).
//
// 서명된 설치 파일만 적용한다:
// - Windows: electron-builder.yml의 win.signtoolOptions.publisherName이 app-update.yml에 들어가고,
//   electron-updater가 내려받은 설치 파일의 Authenticode 서명자를 그 이름과 비교한다(다르면 설치하지 않는다)
// - macOS: Squirrel.Mac이 지금 앱과 같은 Developer ID로 서명된 업데이트만 적용한다(서명 안 된 앱은 업데이트 불가)
// - 패키징하지 않은 개발 실행에서는 확인하지 않는다
// - Linux는 배포 대상이 아니고 AppImage 업데이트는 서명을 확인하지 않으므로 확인하지 않는다
// - 피드는 https만 (config.ts가 설치된 앱에서 강제한다)

export interface UpdaterDeps {
  feedUrl: string | null;
  packaged: boolean;
  platform: NodeJS.Platform;
  onReady(info: DesktopUpdateReady): void;
  log(msg: string, err?: unknown): void;
}

export interface Updater {
  ready: DesktopUpdateReady | null;
  restartToUpdate(): boolean;
  stop(): void;
}

export function startUpdater(d: UpdaterDeps): Updater {
  const state: Updater = { ready: null, restartToUpdate: () => false, stop: () => {} };
  if (!updatesEnabled(d)) {
    d.log(
      `자동 업데이트 꺼짐 (packaged=${d.packaged}, platform=${d.platform}, feed=${d.feedUrl ?? '없음'})`,
    );
    return state;
  }
  const feedUrl = d.feedUrl!;
  autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl });
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.on('error', (err) => d.log('업데이트 확인 실패', err));
  autoUpdater.on('update-downloaded', (info) => {
    state.ready = { version: String(info.version).slice(0, 64) };
    d.onReady(state.ready);
  });
  state.restartToUpdate = () => {
    if (!state.ready) return false;
    autoUpdater.quitAndInstall();
    return true;
  };
  state.stop = scheduleUpdateChecks(() => {
    autoUpdater.checkForUpdates().catch((err: unknown) => d.log('업데이트 확인 실패', err));
  }, DESKTOP_LIMITS.updateCheckIntervalMs);
  return state;
}
