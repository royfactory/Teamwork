# apps/desktop — Electron 셸

호스팅된 웹 앱(`apps/web`)을 로드하는 얇은 셸이다. UI 코드는 여기에 두지 않는다(ADR-05). 설계: 04 §3.2, 요구사항 03 DESK-01~06.

## 명령
```bash
pnpm --filter @weave/desktop start          # 묶고(build) 개발 실행. 웹은 WEAVE_WEB_ORIGIN(기본 localhost:5173)
pnpm --filter @weave/desktop test           # 단위 테스트 (vitest, src/main/*.test.ts)
pnpm --filter @weave/desktop test:electron  # Electron E2E (e2e/, Playwright). real-web.spec.ts는 pnpm dev가 떠 있어야 한다
pnpm --filter @weave/desktop icons          # build/icon.png, build/icons/*.png 다시 그리기 (임시 심볼)
pnpm --filter @weave/desktop package:dir    # 로컬 확인용 압축 안 한 앱 (환경변수·아이콘 검사 생략)
pnpm --filter @weave/desktop package        # 배포 설치 파일 (Windows nsis, macOS dmg·zip). Linux는 거부
```
- 배포 빌드(`package`)는 `WEAVE_WEB_ORIGIN`·`WEAVE_DESKTOP_UPDATE_FEED`(둘 다 https)와 회사 심볼 원본 SVG(`packages/ui/assets/brand/*.svg`)가 없으면 실패한다. 임시 아이콘으로 꼭 만들려면 `WEAVE_DESKTOP_ALLOW_PLACEHOLDER_ICON=1`(06 §6, D7)
- 그 밖의 환경변수: `WEAVE_DESKTOP_START_URL`(하위 경로), `WEAVE_DESKTOP_AUTH_ORIGINS`(로그인 IdP), `WEAVE_DESKTOP_STORAGE_ORIGINS`(파일 미리보기). 값은 빌드할 때 박고, 설치된 앱은 환경변수로 바꿀 수 없다(`.env.example`)
- 서명 키(`CSC_LINK` 등)·공증 계정은 아직 없다. 서명하지 않은 빌드는 자동 업데이트를 받지 못한다

## 구조
```
src/main/
  main.ts            앱 시작, BrowserWindow, 트레이, IPC 연결
  config.ts          웹·로그인·저장소 origin, 업데이트 피드 (빌드 값, 개발 실행만 환경변수로 덮음)
  navigation.ts      이동 규칙(허용 origin, http(s)만 비교, 내장 PDF 뷰어)
  contents-guard.ts  모든 webContents의 이동·새 창 규칙 (web-contents-created)
  permissions.ts     권한 요청 기본 거부   devices.ts  장치 선택 항상 취소
  ipc-guard.ts       브리지 IPC: 보낸 프레임 확인 + Zod 검증
  badge.ts           뱃지·깜빡임 규칙       icons.ts    앱·트레이·뱃지 아이콘을 코드로 그림 (임시)
  window-state.ts    창 크기·위치 기억      settings.ts 기기별 셸 설정 (자동 실행, 트레이에 남기, 깜빡임, 셸 언어 UX-07)
  lifecycle.ts       창 닫기, 실행 인자 딥링크, 딥링크 대기열, 업데이트 주기
  menu.ts            표준 메뉴·단축키       updater.ts  electron-updater (generic 피드)
  i18n.ts            셸이 직접 그리는 문자열 (메뉴, 트레이, 대화상자). 언어는 웹 setLanguage → 저장값 → OS 언어 (UX-07)
  *.test.ts          단위 테스트 (security, contents-guard, shell, review, design-review)
src/preload/preload.ts  contextBridge.exposeInMainWorld('weaveDesktop', …)
e2e/                 desktop.spec.ts(가짜 웹 fixture-server.ts) · real-web.spec.ts(실제 개발 웹)
scripts/             build.mjs(main·preload를 CJS 한 파일로 묶음, --icons) · package.mjs · packaging-env.mjs(배포 전 검사)
build/               icon.png, icons/*.png, entitlements.mac.plist
electron-builder.yml 설치 파일 설정. 앱 ID `com.sae-a.weave`, 스킴 `saeaweave`, electronFuses
```
- 브리지 타입과 IPC 인자 스키마는 `packages/shared/src/desktop/`(`bridge.ts`, `ipc.ts`)에 있다. 웹 쪽 연동은 `apps/web/src/platform`

## 보안 (필수)
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`
- 브리지는 **필요한 함수만** 노출한다. `ipcRenderer` 자체나 범용 `invoke(channel)`을 노출하지 않는다. 웹 앱 origin이 아닌 페이지에는 브리지가 없다
- main 프로세스는 IPC로 받은 인자를 모두 검증한다(Zod)
- 허용된 origin(`WEAVE_WEB_ORIGIN`)이 아닌 곳으로 이동하려 하면 막고 기본 브라우저로 연다. iframe은 웹·저장소 origin과 내장 PDF 뷰어만, 메인 창이 아닌 webContents는 새 창을 언제나 거부한다. `blob:`·`filesystem:`은 막는다
- 로그에는 URL 전체가 아니라 origin + 경로만 남긴다
- 자동 업데이트는 서명된 빌드만 적용한다(Windows `verifyUpdateCodeSignature`, macOS 서명). 피드 URL은 `WEAVE_DESKTOP_UPDATE_FEED`(설치된 앱은 https만). Linux는 업데이트를 확인하지 않는다
- 웹의 iframe에 `sandbox`를 붙이지 않는다(Chromium이 sandbox 프레임에서 PDF를 보여 주지 않음). 대신 위 webContents 규칙으로 막는다 (04 §3.2)

## 관련 요구사항
DESK-01 ~ DESK-06, NOTI-04(알림은 데스크톱 클라이언트 1곳에만 표시), SRCH-01(데스크톱 `Ctrl/Cmd + F`)
