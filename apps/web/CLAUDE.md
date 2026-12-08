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
- 문자열은 `t('key')`로 쓰고 `i18n/locales/ko.json`에 추가한다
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
