# apps/desktop — Electron 셸

호스팅된 웹 앱(`apps/web`)을 로드하는 얇은 셸이다. UI 코드는 여기에 두지 않는다(ADR-05).

## 구조
- `src/main/`: BrowserWindow(창 크기·위치 기억), 트레이, OS 알림, 독·작업표시줄 뱃지, 딥링크 `saeaweave://`, 자동 실행, 자동 업데이트
- `src/preload/`: `contextBridge.exposeInMainWorld('weaveDesktop', …)`. 브리지 타입은 `@weave/shared`에 정의한다
- `build/`: 앱 아이콘(회사 심볼 흰색 + CI 블루 배경, 06 §6), electron-builder 설정. 앱 ID는 `com.sae-a.weave`

## 보안 (필수)
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`
- 브리지는 **필요한 함수만** 노출한다. `ipcRenderer` 자체나 범용 `invoke(channel)`을 노출하지 않는다
- main 프로세스는 IPC로 받은 인자를 모두 검증한다(Zod)
- 허용된 origin(환경변수 `WEAVE_WEB_ORIGIN`)이 아닌 곳으로 이동하려 하면 막고 기본 브라우저로 연다 (`will-navigate`, `setWindowOpenHandler`)
- 자동 업데이트는 서명된 빌드만 적용한다. 피드 URL은 `WEAVE_DESKTOP_UPDATE_FEED` (개발 중에는 로컬 서버)

## 관련 요구사항
DESK-01 ~ DESK-06, NOTI-04(알림은 데스크톱 클라이언트 1곳에만 표시)
