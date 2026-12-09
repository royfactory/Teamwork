# apps/web — React SPA

웹과 데스크톱이 같이 쓰는 UI다. 데스크톱은 이 앱을 호스팅된 URL로 로드한다(ADR-05).

## 구조
- `src/app/`: 라우팅, 앱 셸(레일 68 / 사이드바 260 / 본문 / 우측 패널 400, 06 §4.2)
- `src/features/<기능>/`: 기능별 컴포넌트, 훅, 쿼리. 다른 feature 내부를 import하지 않는다. 공유가 필요하면 `stores/`나 `packages/ui`로 올린다
- `src/realtime/`: WS 클라이언트, 재연결(지수 백오프), 워크스페이스별 커서, 이벤트 → 스토어·쿼리 캐시 반영
- `src/stores/`: Zustand. 사이드바 메타, 읽음 상태, 프레즌스, 입력 중, 전송 대기열
- `src/api/`: fetch 래퍼(Access 토큰은 메모리에만 두고 401이면 자동 갱신), TanStack Query 훅
- `src/platform/`: `window.weaveDesktop`이 있으면 데스크톱 모드로 동작(알림, 뱃지, 딥링크)

## 데이터 흐름 (04 §10)
- 사이드바와 읽음 상태: bootstrap으로 받고 이벤트로 갱신한다 → Zustand
- 메시지 목록: Zustand `stores/workspace.ts` (`byWs[wid].messages[cid]`). 이벤트는 `reduceEvent`로 멱등하게 병합한다. refetch하지 않는다 (04 §10 보정)
- 메시지 병합 기준은 `seq`다. 같은 `id`면 덮어쓰고, 낙관적 항목은 `clientMsgId`로 찾아 바꾼다 (04 §7.6)

## 규칙
- 컴포넌트는 `@weave/ui`를 먼저 찾아 쓴다. 없으면 `ui-component` 스킬로 `packages/ui`에 추가한다. 이 앱에서 범용 컴포넌트를 새로 만들지 않는다
- 스타일은 Tailwind 시맨틱 토큰 클래스만 쓴다(`bg-canvas`, `text-fg-muted`). hex 값이나 primitive 색을 쓰지 않는다
- 문자열은 `t('key')`로 쓰고 `i18n/locales/ko.json`과 `en.json`에 **같은 키로** 추가한다(`locales.test.ts`가 키·자리표시자 불일치를 막는다). 수가 들어가면 복수형 키: 영어 `키_one`·`키_other`, 한국어 `키_other` 하나, 부를 때는 `t('키', { count })`
- 메시지 본문은 `@weave/editor`의 렌더러로만 그린다. `dangerouslySetInnerHTML`은 쓰지 않는다
- 입력창 Enter 처리 전에 `event.isComposing`을 확인한다 (MSG-01)
- 메시지 목록은 TanStack Virtual로 가상화한다(`features/channel/MessageList.tsx`, MSG-09). 행 높이는 실측, 과거가 붙을 때는 화면 맨 위 **메시지 행**을 기준으로 위치를 유지한다(날짜 구분선·맨 위 안내 행은 기준으로 쓰지 않는다). 날짜 구분선 sticky 대신 맨 위 행 날짜를 띄운다. 목록은 `aria-live="off"`, 새 메시지 알림은 목록 밖 영역이 읽는다. 바꿀 때는 `MessageList.test.tsx`(1만 건, 위치 유지)를 함께 고친다
- 처음 위치(구분선·링크·맨 아래)는 `MessageList`의 `settle()`이 매 프레임 측정값으로 다시 맞춘다. 확정 전(`positioned=false`)에는 스크롤로 불러오기·맨 아래 따라가기·`onAtBottomChange`를 하지 않는다(`ChannelBody`의 `atBottom`은 그 전까지 `null`)
- 메시지 행(`MessageItem`, `data-message-row`)은 `tabIndex=-1`. 목록에서 ↑/↓로 옮기고 행 포커스 시 툴바(roving)가 보인다. 툴바는 `visibility`로 숨긴다(display:none 금지: Tab이 안 들어간다)
- `socket.ts`의 연결 시도는 세대(`gen`)를 확인한다. 티켓을 기다리는 사이 stop()이 오면 소켓을 만들지 않는다
- 메시지 링크는 `/w/:wid/c/:cid?m=<messageId>`다(링크 복사와 같다). 들어오면 GET message → around 로드 → 가운데로 스크롤 → `bg-highlight` 2초 뒤 1초에 걸쳐 사라짐. 처리한 뒤 `m`은 주소에서 지운다
- 행에서 쓰는 날짜 포맷은 `lib/format.ts`의 캐시된 `Intl.DateTimeFormat`을 쓴다(행마다 새로 만들면 스크롤이 느려진다)
- 서버 데이터는 TanStack Query로 가져온다. 예외: 메시지 페이지는 `useChannelMessages`가 받아서 스토어에 넣는다
- 읽음 처리는 창에 포커스가 있을 때만 한다(NOTI-01). `focus` 이벤트가 오지 않는 경우가 있어 안 읽음이 있는 동안 1초마다 확인한다
- E2E에서 쓰는 개발 모드 전용 훅: `window.__weaveRealtime.drop()` (WebSocket만 끊음)
- 읽음 상태: `read_state.updated`·`/unread`·`/read-all` 응답은 권위 있는 값으로 덮어쓴다(`setReadState(..., authoritative=true)`). 로컬 처리와 `/read` 응답만 앞으로 이동. "안 읽음으로 표시" 뒤에는 Esc나 전송 전까지 자동 읽음 처리를 멈춘다
- 전송 대기열(RT-05): `features/channel/sendQueue.ts` + `lib/outbox.ts`(IndexedDB). 보내기는 항상 대기열을 거친다. `flush()`는 하나만 돌고 보낸 순서를 지킨다
- 레일 뱃지(WS-02): 불러오지 않은 워크스페이스의 이벤트는 `socket.ts`가 `stores/rail.ts`로 보낸다. 그 커서도 subscribe에 함께 보낸다. subscribe는 300ms 디바운스(게이트웨이 한도 10초 5회), `RATE_LIMITED` 오류 프레임이면 5초 뒤 한 번 다시 보낸다
- 마지막 위치(`lib/lastLocation.ts`)와 사이드바 설정(`stores/sidebarPrefs.ts`)은 localStorage에 둔다
- 코드 분할: 메시지 화면, 작성기(`ComposerBox`, 편집용 `EditComposer`), 대화상자, 로그인 화면은 `lazy()`로 불러온다. `@weave/editor`를 동적 import하지 말고 로컬 모듈을 거친다(렌더러를 정적으로 쓰는 청크와 겹치면 분할이 안 된다). `@weave/ui`·`@weave/editor`는 `sideEffects: false`

## M2
- 이벤트 타입은 `WeaveEvent`(stores/workspace.ts에서 `WeaveEvent`로 다시 내보낸다). 메시지 단위 순수 함수는 `stores/messages.ts`(타임라인 포함, 리액션 병합, reactions 보존). 메시지를 고칠 때는 `mapMessage`(채널 목록 + 스레드 캐시 모두)를 쓴다
- 메시지 행이 쓰는 값·동작은 `MessageContext`(`useMessageCtxValue`)로 넣는다: 대화방 화면, 스레드 패널
- 렌더러에는 `resolve`(ID → 지금 이름, 채널 접근, 이모지 글자)를 넘긴다. 사이드바에 없는 채널은 `lib/channelAccess.ts`가 한 번 확인하고, 확인 전·404는 "비공개 채널"(저장된 label도 보여주지 않는다)
- 이모지 데이터(`lib/emoji.ts`)는 처음 쓸 때 불러오는 별도 청크다. 불러오기 전에는 `:name:` 글자
- 사이드바 항목의 안 읽음·임시 저장은 링크 이름이 아니라 `aria-describedby`로 알린다(E2E가 이름으로 찾는다). DM 프레즌스 점도 장식
- 스레드 패널은 `?thread=<rootId>`로 연다(대화방 화면 오른쪽 400px)
- 이모지 글자는 `emojiChar()`(빌드할 때 만든 맵 `virtual:emoji-chars`, `emoji-map.plugin.ts`)로 바로 그린다. 한국어 이름이 든 전체 데이터(`loadEmoji`)는 선택기·`:` 자동완성에서만 불러온다. 다른 곳에서 `useEmojiData()`를 부르지 않는다
- 렌더러 `labels`는 필수(unknownUser, privateChannel 포함). 멘션·채널 링크의 저장된 label은 화면에 쓰지 않는다(보안 검토)
- WebSocket 종료 코드 4008(동시 연결 상한)이면 자동 재연결하지 않는다 (`socket.ts`, 배너 [다시 연결])
- 전송이 4xx로 거절되면 대기열에서 자동으로 다시 보내지 않고 이유(`PendingMessage.error`)를 보여준다. @channel·@here 분당 한도(429)는 따로 안내
- 하위 경로 서빙: 주소·API·WS·복사 링크는 반드시 `lib/basePath.ts`(`appPath`, `appUrl`, `apiPath`, `wsUrl`)를 거친다. `location.origin + '/…'`나 `'/api/v1'`을 직접 쓰지 않는다. 라우터는 `basename: BASE_PATH`

## M3
- 첨부: 업로드는 `stores/uploads.ts`(+ `lib/upload.ts` 순수 전이 `transition`). 크기 한도는 `bootstrap.limits.maxFileSizeMb`(`WorkspaceState.maxFileSizeMb`). 메시지 첨부는 `features/files/Attachments.tsx`만 그린다. `attachmentOnly`면 미리보기 금지, `previewKind`로 이미지 격자/PDF·동영상 미리보기를 고른다
- 파일·아바타 이미지는 `<img src>`에 Bearer를 못 실으므로 반드시 `useFileUrl`/`getFileUrl`(서명 URL, 묶음 요청 + 만료 캐시)을 거친다. 아바타는 `lib/avatar.ts`의 `avatarSrc(user, size)`(만료된 URL은 null → 이니셜)
- 검색 하이라이트는 `@weave/editor`의 `HighlightedText`(평문 + 구간 → React 노드). HTML을 만들지 않는다
- 검색 상태는 URL의 `q` 하나다. 필터를 바꿀 때는 `lib/searchFilters.ts`의 `applyFilter`로 검색어를 다시 쓴다
- 알림: `features/notifications/notifier.ts`(표시·권한), `push.ts`(서비스 워커·구독), `dnd.ts`(방해금지 API + 내 상태 반영). 서비스 워커 파일은 `public/sw.js`이고 주소는 `appPath('/sw.js')`, 범위 `appPath('/')`
- 방해금지 표시는 `useInDnd`/`useDisplayPresence`(`PresenceDot` `dnd` = 달 모양)
- 드롭 영역은 `features/files/FileDropZone.tsx`(`useFileDrop` + `DropOverlay`): 대화방 화면·스레드 패널 전체. 작성기 자체에는 드래그 처리를 두지 않는다. 업로드 낭독·거절 안내는 `stores/uploads.ts`의 `notices`를 작성기의 `UploadLiveRegion`이 읽는다
- 목록 시각은 `whenLabel`(오늘이면 시각만, 아니면 날짜 + 시각)
- 하위 경로 실행: 서버가 준 스토리지·아바타 절대 URL은 `viaBasePath()`(lib/basePath.ts)로 `{BASE_PATH}/s3`·`{BASE_PATH}/api/v1`로 바꿔 요청한다(원점은 빌드 env `WEAVE_PUBLIC_S3_ORIGIN`·`WEAVE_PUBLIC_API_ORIGIN`, 기본 `http://localhost:8333`·`http://localhost:4000/api/v1`, BASE_PATH가 없으면 그대로). `scripts/s3-proxy.mjs`는 내부 주소 기준으로 서명(X-Amz-SignedHeaders)·만료를 검증한 뒤 그대로 넘긴다


## ADM
- 관리 화면은 `features/admin`(`AdminPage` 탭 `?tab=members|settings`, `MembersPanel`, `WorkspaceSettingsPanel`, `TransferOwnershipDialog`). 관리자·소유자만 메뉴가 보이고, 직접 주소로 오면 금지 화면을 그린다(서버도 403). 멤버 목록은 TanStack Query 무한 페이지이고 응답·`member.*`·`user.updated`는 `memberCache.ts`의 `setQueryData`로 반영한다. 표는 네이티브 `<table>`(06 §5.1 Table 보류)
- 비활성화·나간 멤버: bootstrap `inactiveUsers`는 이름 표시 전용(비활성화만 "(비활성화됨)", 나간 사람은 표식 없음). 멘션 자동완성·DM 대상·빠른 전환기·멤버 선택은 `users`(활성)만 쓴다
- 워크스페이스에서 빠짐(04 §7.5 6번): 본인 대상 `member.deactivated`/`member.left`, 재연결 `ready.cursors`에 없는 불러온 워크스페이스, bootstrap 404·403은 모두 `features/shell/useWorkspaceExit.ts`로 처리한다(레일에서 빼고 다른 워크스페이스로 옮긴 뒤 안내, 그 wid 캐시 정리)
- slug 주소 `/s/:slug/*`는 `GET /workspaces/by-slug`로 찾아 `/w/:wid/*`로 바꾼다(쿼리 유지). 앱 안 링크는 계속 ID 기준
- 보안 헤더(ADM-04): 정책은 `@weave/shared`의 `webSecurityHeaders()` 한 곳이다. `scripts/security-headers.mjs`가 환경 → 옵션 변환과 `frame-src`(PDF 미리보기 iframe, 스토리지 origin만) 덮어쓰기를 맡고, serve-proxied·`vite preview`가 같은 함수를 쓴다. vite dev(5173)는 HMR 인라인 스크립트 때문에 CSP를 붙이지 않는다 → **CSP 확인은 5180(serve-proxied)에서** 한다
  - 인라인 `<script>`, `eval`, 외부 CDN을 쓰지 않는다(script-src `'self'`만). 새 외부 origin(이미지·연결)이 필요하면 공용 정책을 고친다
  - 운영 호스팅 설정: `node scripts/security-headers.mjs --nginx`(CloudFront면 `--json`). 운영(https) 모드는 `WEAVE_PUBLIC_API_URL`·`WEAVE_PUBLIC_GATEWAY_URL`·`WEAVE_S3_PUBLIC_ENDPOINT`가 없으면 실패한다. 예시: `deploy/nginx-security-headers.conf.example`(생성 결과, 손으로 고치지 않는다)
- 5180 serve-proxied: HSTS·`upgrade-insecure-requests`는 HTTPS일 때만 붙인다 — `WEAVE_PROXIED_HTTPS=1`, 또는 `x-forwarded-proto: https`, 그것도 없으면 Host가 `WEAVE_EXTRA_WEB_ORIGINS`의 호스트일 때. 포트는 `WEAVE_PROXIED_PORT`(기본 5180). 쿠키 `Path=/api/…`를 기준 경로가 붙은 주소로 바꿔 준다

## UX (11주차)
- 좁은 화면(768px 미만, `NARROW_QUERY`): 레일+사이드바 드로어와 스레드 전체 화면 시트(06 §4.2). 오버레이는 `@weave/ui`의 `useModalLayer`를 쓴다(뒤 화면 `inert`, 포커스 가두기, IME 조합 중 Esc 무시, 닫으면 연 요소로 복귀). 직접 `inert`·포커스 트랩을 만들지 않는다
- 앱 높이는 `h-app`(`var(--app-height, 100dvh)`, `visualViewport`로 갱신). `h-screen`·`100vh`를 쓰지 않는다(모바일 키보드에 작성기가 가려진다)
- 줄바꿈: `body`는 `overflow-wrap: break-word`. `overflow-wrap: anywhere`는 메시지 본문(렌더러)·검색 하이라이트·작성기에만 쓴다. 탭 목록은 줄바꿈하지 않고 가로 스크롤
- 화면 언어(UX-07): 기준은 서버 `MeDto.locale`(`lib/languageSync.ts`). 우선순위 서버 값 > 브라우저 언어, localStorage는 첫 화면 캐시. 설정 화면은 `PATCH /me { locale }`, 다른 기기는 `me.updated`. 데스크톱이면 `setDesktopLanguage`로 셸에 알린다. 서비스 워커는 `sw.js?lang=`(`push.ts`가 붙인다)
- 아바타 이니셜은 `::before`(`data-initials`) + `aria-hidden`이다. 이니셜 글자를 DOM 텍스트로 넣지 않는다
- 글꼴은 `public/fonts/pretendard`(직접 호스팅, OFL). CDN 글꼴을 추가하지 않는다(CSP `font-src 'self'`)
