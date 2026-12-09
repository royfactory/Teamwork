# 시스템 아키텍처 및 API 설계 (MVP)

> 기준 문서: [02-mvp-scope.md](./02-mvp-scope.md), [03-requirements.md](./03-requirements.md)
> 작성일: 2026-12-08 · 갱신: 2026-12-09 (M3 점검, M4 데스크톱 보안 검토·QA 점검, ADM 점검, UX 단계 점검, 11주차 OPS 안정화: 09 운영 문서, 안정화 점검, C7 보관 기간 정리 §8.7) · 상태: **초안 (v0.8)**
> 상세 테이블 정의는 `05-erd.md`에서 다룬다. 이 문서에는 아키텍처를 이해하는 데 필요한 정도만 적는다.

---

## 1. 설계 원칙

1. **쓰기는 REST, 읽기 push는 WebSocket**: 메시지 전송 등 모든 변경은 HTTP로 하고, 실시간 이벤트는 WebSocket으로 받기만 한다. 재시도, 멱등성, 권한 검사가 한 경로로 모인다.
2. **DB가 진실의 원천**: 실시간 이벤트는 DB 커밋 이후에만 발행한다. 클라이언트는 이벤트를 놓쳐도 DB에서 다시 받아올 수 있다.
3. **외부 의존성은 Provider 뒤에**: 스토리지, 메일, SSO, 검색, 푸시는 인터페이스로 추상화하고, 개발 중에는 로컬 대체재를 쓴다(02 §5).
4. **단순한 것부터**: 서비스는 3개(API, Gateway, Worker)로 시작한다. 마이크로서비스, Kafka, 별도 검색 클러스터는 필요가 확인되면 도입한다.
5. **권한은 서버에서, 모든 경로에서**: REST, WebSocket, 검색, 파일 URL 모두 같은 권한 모듈을 거친다(ADM-03).

---

## 2. 기술 스택 확정

| 영역 | 선택 | 이유 |
|---|---|---|
| 언어 | **TypeScript** (전 구간) | 프론트, 백엔드, 데스크톱이 타입과 스키마를 공유 |
| 모노레포 | pnpm workspace + Turborepo | 빌드 캐시, 패키지 간 의존성 관리 |
| 웹 프론트 | React 19 + Vite, React Router | SPA. SSR이 필요 없음(로그인 후 앱) |
| 서버 상태 | TanStack Query | 캐시, 낙관적 업데이트, 무한 스크롤 |
| 클라이언트 상태 | Zustand | 실시간 이벤트를 받아 스토어에 반영 |
| UI | Tailwind CSS + Radix UI | 접근성을 갖춘 기본 컴포넌트 |
| 가상 스크롤 | TanStack Virtual | 역방향 무한 스크롤, 가변 높이 지원 (MSG-09) |
| 에디터 | Tiptap (ProseMirror) | 멘션·이모지·채널 자동완성 확장, JSON 저장 (MSG-02) |
| 데스크톱 | Electron | 02 §8 결정 |
| API 서버 | **NestJS (Fastify 어댑터)** | 모듈 구조, 가드 기반 권한, 팀 협업에 적합 |
| 검증 / 스키마 | Zod (`packages/shared`) | 요청·응답·이벤트 스키마를 프론트와 공유 |
| ORM | Drizzle ORM | SQL에 가까워 커서 페이지네이션, FTS 쿼리 작성이 쉬움 |
| DB | **PostgreSQL 17** + `pg_bigm` | 한글 2-gram 부분 일치 검색 (SRCH-01) |
| 캐시 / Pub/Sub / 프레즌스 | **Redis 7** | Pub/Sub, TTL 키, Rate limit, 큐 |
| 작업 큐 | PostgreSQL `jobs` 아웃박스 (M2) → 필요하면 BullMQ (Redis) | 알림 대상 계산, 초대 메일 (M2) · 썸네일, 이메일 지연 발송 (M3) |
| WebSocket | `ws` (Node) | Socket.IO보다 가볍고, 프로토콜을 직접 제어 |
| 이미지 처리 | sharp | 썸네일, EXIF 제거 (FILE-02, FILE-06) |
| 테스트 | Vitest, Testcontainers, Playwright, k6 | §13 |

---

## 3. 시스템 구성도

```
                         ┌──────────────────────────────┐
                         │  Clients                     │
                         │  - Web (React SPA)           │
                         │  - Desktop (Electron shell → │
                         │    같은 Web 앱 로드)          │
                         └───────┬──────────────┬───────┘
                       HTTPS REST│              │WSS
                                 ▼              ▼
                    ┌─────────────────────────────────────┐
                    │   Reverse Proxy / LB (TLS 종료)      │
                    │   /api/*  → API   ·  /ws → Gateway   │
                    └──────┬───────────────────┬──────────┘
                           │                   │ (sticky 불필요)
             ┌─────────────▼──────┐   ┌────────▼───────────┐
             │  API Server (N대)   │   │  WS Gateway (N대)   │
             │  NestJS             │   │  ws + 구독 필터     │
             │  - 인증/권한         │   │  - 연결 관리        │
             │  - 도메인 로직       │   │  - 프레즌스 heartbeat│
             │  - 이벤트 발행       │   │  - 이벤트 팬아웃     │
             └──┬──────┬──────┬───┘   └───┬────────────┬───┘
                │      │      │           │ SUBSCRIBE  │
                │      │      │ PUBLISH   │            │
                │      │      └──────────▶│   Redis    │◀──── Worker
                │      │                  │ Pub/Sub ·  │      (jobs 큐) 
                │      │      ┌──────────▶│ Presence · │      - 알림 계산/발송
                │      │      │  enqueue  │ Queue ·    │      - 썸네일/MIME 검사
                │      │      │           │ RateLimit  │      - 이메일 지연 발송
                ▼      │      │           └────────────┘      - 검색 인덱싱
        ┌──────────────┐│      │                               - 파일 정리
        │ PostgreSQL   ││      │                                    │
        │ (+ pg_bigm)  │◀──────┴────────────────────────────────────┘
        └──────────────┘│
                        ▼
              ┌───────────────────────── Providers (어댑터) ─────────────────────┐
              │ Storage(S3/SeaweedFS) · Mail(SMTP/Mailpit) · Auth(OIDC/Mock)          │
              │ Search(PG/Meilisearch) · Push(WebPush)                            │
              └───────────────────────────────────────────────────────────────────┘
```

### 3.1 서비스 책임

| 서비스 | 책임 | 상태 보관 | 확장 |
|---|---|---|---|
| **API** | REST 엔드포인트, 인증, 권한 검사, DB 쓰기, 이벤트 기록·발행, 작업 등록 | 없음 | 수평 확장 |
| **Gateway** | WebSocket 연결 유지, 이벤트를 받을 연결 골라서 전달, heartbeat, 입력 중·프레즌스 이벤트 중계 | 연결별 구독 정보(메모리) | 수평 확장. 연결 수 기준 |
| **Worker** | 비동기 작업: 알림, 파일 후처리, 이메일, 인덱싱, 만료 처리(상태 메시지, DND) | 없음 | 큐 단위로 수평 확장 |

> MVP 운영 초기에는 세 서비스를 같은 이미지의 다른 엔트리포인트로 배포한다(`node dist/main.js --role=api|gateway|worker`).

### 3.2 데스크톱 앱 구조
- Electron 셸은 **서버에 호스팅된 웹 앱 URL을 로드**한다. 웹을 배포하면 데스크톱에도 바로 반영되고, 셸 자체는 가끔만 업데이트하면 된다(DESK-04).
- 데스크톱 전용 기능(OS 알림, 뱃지, 트레이, 딥링크, 자동 실행)은 `preload`의 `window.weaveDesktop` 브리지로만 노출한다.
- 웹 앱은 `window.weaveDesktop`이 있는지 보고 데스크톱 모드인지 판단한다. 데스크톱 모드면 Web Push 대신 브리지로 알림을 띄운다.
- 셸 메뉴 언어(UX-07, 2026-12-09): 브리지 `setLanguage({ language: 'ko' | 'en' })`(IPC `weave:desktop:set-language`, `DesktopSetLanguageArgs`). 웹이 지금 화면 언어(브라우저 따르기면 해석한 결과)를 시작할 때와 바뀔 때 보내고, 셸은 메뉴·트레이를 그 언어로 다시 만든다. 받기 전과 이 함수가 없는 이전 셸은 OS 언어를 따른다(그래서 브리지 타입에서 선택 멤버). main은 다른 브리지 IPC와 같이 보낸 프레임(웹 앱 최상위)과 인자(Zod)를 확인하고, 앱 메뉴·트레이 메뉴·트레이 툴팁·Windows 뱃지 설명·설정 오류 대화상자를 그 언어로 다시 그린다. 마지막 값은 기기별 `userData/settings.json`의 `language`에 저장해 다음 실행부터 처음부터 그 언어로 그린다(`getSettings`에는 싣지 않는다). OS 알림 제목·본문은 웹이 자기 언어로 만든다. 웹은 앱 시작 때와 언어가 바뀔 때 `lib/languageSync.ts`에서 부른다. 실제 웹 → 셸 E2E(`apps/desktop/e2e/real-web.spec.ts` "UX-07 …setLanguage…") 통과(2026-12-09)
- 트레이 "방해금지" 토글(`toggle-dnd` 명령, 2026-12-09 구현 중 결정): 웹이 받아 꺼져 있으면 수동 방해금지 1시간(`PUT /me/dnd`), 켜져 있으면 해제(`DELETE /me/dnd`, 스케줄은 그대로)한다. 방해금지 상태의 진실은 서버이고, 트레이 체크 표시는 웹이 `setDndState`로 알린다 (03 DESK-03).
- 보안: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. 허용 origin이 아닌 페이지로 이동하면 막고 외부 브라우저로 연다.
- 보안 세부 (2026-12-09 보안 검토):
  - 브리지는 `WEAVE_WEB_ORIGIN`의 최상위 프레임에만 응답하고, IPC 인자는 main이 `packages/shared`의 Zod 스키마로 다시 검증한다.
  - origin 비교는 http(s) URL만 한다. `blob:`·`filesystem:`은 막는다.
  - iframe은 웹 앱, 파일 저장소(`WEAVE_DESKTOP_STORAGE_ORIGINS`), Chromium 내장 PDF 뷰어 확장 프레임만 연다. PDF 뷰어 프레임을 막으면 PDF 미리보기가 빈 화면이 된다.
  - 새 창을 외부 브라우저로 넘기는 것은 최상위 프레임이 요청했을 때만이다. Electron이 요청 프레임을 알려 주지 않아 referrer로 판단한다.
  - 웹의 iframe `sandbox`는 쓰지 않는다. 이유: Chromium이 sandbox 프레임에서는 PDF를 보여 주지 않는다. 대신 셸이 `web-contents-created`에서 메인 창이 아닌 모든 webContents(PDF 뷰어·게스트 등)에 대해 새 창을 언제나 거부하고, 이동은 웹 앱·저장소 origin만 허용한다. 기본 브라우저로도 넘기지 않는다. 메인 창의 규칙은 그대로다.
  - Electron 45.6.1에서 PDF 뷰어는 메인 창 webContents 안의 프레임으로 열리는 것을 확인했다(별도 webContents 없음). 그래서 위 webContents 규칙은 앞으로 생길 게스트를 위한 방어다.
  - 권한 요청은 기본 거부한다(클립보드 쓰기·전체 화면만 허용). Bluetooth·HID·Serial·USB 장치는 언제나 거부한다.
  - 로드 실패 등 셸 로그에는 URL의 origin + 경로만 남긴다(쿼리의 서명·토큰이 로그에 남지 않게).
  - Electron 퓨즈: `runAsNode`·`NODE_OPTIONS`·`--inspect` 끔, asar 무결성 검사, asar 밖 코드 로드 금지.
- 설치 파일 설정: `WEAVE_WEB_ORIGIN`과 `WEAVE_DESKTOP_UPDATE_FEED`를 빌드할 때 박는다. 둘 다 https여야 하고, 없으면 빌드가 실패한다. 설치된 앱은 환경변수로 바꿀 수 없고, 웹 origin이 없거나 https가 아니면 시작하지 않는다. 루프백 http는 개발 실행과 E2E에서만 허용한다.
- 앱 아이콘: 회사 심볼 원본 SVG가 아직 없어 셸이 임시 심볼을 코드로 그린다. 배포 빌드는 원본 SVG(`packages/ui/assets/brand/*.svg`)가 없으면 실패한다(`WEAVE_DESKTOP_ALLOW_PLACEHOLDER_ICON=1`이면 경고만, 06 §6·D7).
- 배포 OS는 Windows 10+와 macOS 12+다(02 §4). **Linux 설치 파일은 배포하지 않는다.** 이유: AppImage 자동 업데이트는 서명을 확인하지 않아 DESK-04의 "서명된 설치 파일만 적용"을 지킬 수 없다. 셸도 Linux에서는 업데이트를 확인하지 않는다(개발·E2E 실행만 지원).

---

## 4. 모노레포 구조

> 상세 구조, 의존성 방향, 이름 규칙은 [07-folder-structure.md](./07-folder-structure.md)를 따른다. Mock OAuth는 별도 앱 없이 `infra/docker-compose.yml`의 컨테이너로 띄운다.

```
sae-a-weave/
├── apps/
│   ├── web/                 # React SPA
│   ├── desktop/             # Electron 셸 (main, preload)
│   └── server/              # NestJS — api / gateway / worker 엔트리포인트
│       └── src/
│           ├── main.ts      # --role 분기
│           ├── modules/     # auth, users, workspaces, channels, messages,
│           │                # threads, reactions, files, search, notifications,
│           │                # presence, drafts, admin
│           ├── realtime/    # event publisher, gateway server
│           ├── jobs/        # jobs 아웃박스 처리기, cron
│           └── common/      # guards, filters, rate-limit, permission
├── packages/
│   ├── shared/              # Zod 스키마, API 타입, 이벤트 타입, 상수, 에러 코드
│   ├── db/                  # Drizzle 스키마, 마이그레이션, 시드
│   ├── providers/           # Storage/Mail/Auth/Search/Push 인터페이스와 구현체
│   ├── editor/              # Tiptap 확장 (멘션, 채널, 이모지), 메시지 렌더러
│   ├── ui/                  # 디자인 시스템 컴포넌트
│   └── config/              # eslint, tsconfig, tailwind preset
├── infra/
│   ├── docker-compose.yml   # postgres, redis, storage(SeaweedFS), mailpit, mock-oauth
│   └── postgres/Dockerfile  # PostgreSQL 17 + pg_bigm
└── document/
```

- **메시지 렌더러는 `packages/editor`에 하나만** 둔다. 웹, 데스크톱, 이메일 알림 미리보기가 같은 렌더러를 쓰고, 이스케이프 규칙도 한 곳에서 관리한다(MSG-02 보안).

---

## 5. 데이터 모델 핵심 결정

### 5.1 ID 전략
| 대상 | 방식 | 이유 |
|---|---|---|
| 모든 엔티티 PK | **UUIDv7** | 시간순 정렬 가능, 추측 불가, 분산 생성 가능 |
| 대화방 내 메시지 순서 | **`channel_seq` (bigint)** | 대화방별로 엄격하게 단조 증가. 페이지네이션, 안 읽음 계산, 점프에 사용 |
| 이벤트 순서 | **`workspace_event_seq` (bigint)** | 워크스페이스별 이벤트 로그 순서. 델타 동기화 커서 |
| 클라이언트 멱등 키 | `client_msg_id` (UUID) | `UNIQUE(channel_id, user_id, client_msg_id)` |

**`channel_seq` 발급**: 메시지를 넣는 트랜잭션 안에서 아래 쿼리로 발급한다.
```sql
UPDATE channels SET last_seq = last_seq + 1, last_message_at = now()
 WHERE id = $1 RETURNING last_seq;
```
이 방식은 채널 행에 락을 잡는다. 채널당 초당 수십 건까지는 문제가 없고, 사내 규모에서는 충분하다.

### 5.2 안 읽음 계산
- `channel_members.last_read_seq`에 읽음 위치를 저장한다.
- `channels.last_seq`는 순번 발급용 카운터다. 스레드 답글과 시스템 메시지도 이 값을 올린다.
- 따로 `channels.last_unread_seq`를 둔다. **안 읽음으로 칠 메시지**(채널 본문에 보이는 일반 메시지: 루트 메시지와 "채널에도 보내기" 답글. 시스템 메시지는 제외)가 생길 때만 갱신한다.
- 안 읽음 여부는 `channels.last_unread_seq > channel_members.last_read_seq`로 판단한다. 비용이 O(1)이다.
- 메시지를 보내면 보낸 사람의 `last_read_seq`를 그 메시지의 seq로 함께 올린다. 그래서 내 메시지는 안 읽음으로 잡히지 않는다(NOTI-01).
- 멘션 수는 `mention_inbox` 테이블(사용자별로 아직 읽지 않은 멘션)에서 센다. 멘션된 메시지를 읽으면 행을 지운다.
- 사이드바 굵게 표시는 "안 읽은 메시지가 있음"만 알면 되므로 개수를 세지 않는다.

### 5.3 스레드
- `messages.thread_root_id`가 NULL이면 루트 메시지, 값이 있으면 스레드 답글이다.
- 스레드 답글도 같은 `channel_seq`를 쓴다. 다만 채널 목록을 조회할 때는 `thread_root_id IS NULL OR also_send_to_channel` 조건으로 걸러낸다.
- 루트 메시지에는 `reply_count`, `last_reply_at`, `reply_participant_ids`(최대 5개)를 비정규화해 둔다(THR-02).
- `thread_followers(thread_root_id, user_id, last_read_reply_seq)`로 팔로우와 스레드 읽음 상태를 관리한다(THR-04, THR-05).

### 5.4 메시지 본문
- `content_json`: Tiptap JSON. 렌더링의 원본이다.
- `content_text`: 멘션은 `@이름`, 서식은 제거한 일반 텍스트. 검색 인덱스와 알림 미리보기에 쓴다.
- 멘션은 `message_mentions(message_id, user_id | special)`로 따로 저장하고, 알림 계산에 쓴다.

### 5.5 멀티테넌시
- 하나의 DB를 공유하고, 테넌트에 속한 모든 테이블에 `workspace_id`를 둔다. 인덱스는 `workspace_id`를 선두 컬럼으로 잡는다.
- 리포지토리 계층의 모든 쿼리는 `workspaceId`를 필수 인자로 받는다. 인자가 없으면 타입 에러가 난다.
- PostgreSQL RLS(Row Level Security)는 Phase 2에서 추가 방어선으로 검토한다.

### 5.6 삭제 정책
- 메시지, 파일, 채널 멤버십은 **소프트 삭제**(`deleted_at`)한다. 삭제된 메시지 본문은 30일 뒤 Worker가 지운다(03 §17 Q3).
- 파일 본체는 삭제 후 24시간 유예를 둔 뒤 스토리지에서 지운다(FILE-05).

---

## 6. REST API 설계

### 6.1 공통 규약
| 항목 | 규칙 |
|---|---|
| Base URL | `/api/v1` |
| 인증 | `Authorization: Bearer <access_token>` |
| 워크스페이스 범위 | `/api/v1/workspaces/{workspaceId}/...` 경로에 포함 |
| 형식 | JSON. 필드명은 `camelCase`, 시각은 ISO 8601 UTC |
| 페이지네이션 | 커서 방식. `?cursor=...&limit=50`, 응답에 `nextCursor` 포함 |
| 메시지 페이지네이션 | `?before={seq}` / `?after={seq}` / `?around={seq}` (MSG-09) |
| 멱등성 | 메시지 생성은 `clientMsgId`, 그 밖의 생성 API는 `Idempotency-Key` 헤더(선택) |
| 에러 형식 | `{ "error": { "code": "CHANNEL_NOT_FOUND", "message": "...", "details": {} } }` |
| 권한 없음 | 리소스가 있는지 숨겨야 하는 경우 `404` (ADM-03) |
| 읽기 전용 DM (CH-06) | 상대가 비활성화됐거나 나간 1:1 DM에 보내기·답글·편집·리액션 추가·첨부 → `403 CONVERSATION_READ_ONLY`, `details.reason` = `peer_deactivated` \| `peer_left`. 대화방은 보이므로 404가 아니다. 읽기·내 메시지 삭제·리액션 취소는 된다 |
| Rate limit | `429` + `Retry-After` 헤더. 사용자별: 메시지 전송·편집 초당 5건, 채널 생성 분당 20, DM 열기·멤버 추가 분당 30, 워크스페이스 생성 시간당 5, `PATCH /me` 분당 20, WS 티켓 분당 30, `GET /sync` 분당 120. IP별: 로그인 분당 30. 클라이언트 IP는 `WEAVE_TRUST_PROXY`로 지정한 프록시의 `X-Forwarded-For`만 믿는다(기본: 믿지 않음) |
| 이벤트 커서 | 변경 API의 응답 헤더 `X-Event-Seq`. 클라이언트가 자기 변경을 중복 적용하지 않게 한다 |
| 보안 헤더 (ADM-04) | API: helmet(CSP `default-src 'none'`, `X-Content-Type-Options: nosniff`, `frame-ancestors 'none'`, 운영 HSTS) + JSON 응답 `Cache-Control: no-store`. 웹 문서: `packages/shared/src/security/headers.ts`의 `webSecurityHeaders()`(CSP, HSTS, nosniff, Referrer-Policy, Permissions-Policy, COOP) 한 곳에서 만들고 serve-proxied·`vite preview`·운영 호스팅이 같은 값을 쓴다(`apps/web/scripts/security-headers.mjs`: 환경 → 옵션, `--nginx`/`--json` 출력, 운영 https 모드는 API·게이트웨이·스토리지 주소가 없으면 실패. 예시 `apps/web/deploy/nginx-security-headers.conf.example`). `frame-src`는 FILE-03 PDF 미리보기 iframe을 위해 스토리지 origin만(개발 VM은 같은 origin의 중계 경로 `{기준 경로}s3/`만) 연다 — `'self'`는 열지 않는다. 📝 보정(2026-12-09 보안 검토): 처음 정책은 `frame-src 'none'`이라 PDF 미리보기를 막았다. 지금은 웹 스크립트(`withFrameSources`)가 이 지시어를 바꾸며, 공유 정책(`frameSources` 옵션)으로 옮기고 낡은 주석("PDF는 새 창으로")을 고치는 일이 남았다(공용 파일 수정 권한 확인 대기, 00 §3.5 C4, 08 D-SHARED). vite dev(5173)는 Fast Refresh 인라인 스크립트 때문에 CSP를 붙이지 않는다 |
| 전송 (ADM-04) | 운영은 HTTPS/WSS만. `NODE_ENV=production`이면 `WEAVE_WEB_ORIGIN`·`WEAVE_PUBLIC_API_URL`이 https가 아니거나 `WEAVE_COOKIE_SECURE=false`면 기동하지 않는다. TLS는 앞단(로드밸런서)에서 끝낸다 |

### 6.2 엔드포인트 목록

> 구현 현황(2026-12-09 점검): 아래 표에서 **아직 코드에 없는 경로**는 AUTH-01·03·04(`/auth/signup`·`verify-email`·`password/*`·`sso/*`, Entra 연결 때)와 `/workspaces/discover`(WS-04)다. 나머지는 컨트롤러와 일치한다(`GET /sync`는 2026-12-09, ADM 단계의 워크스페이스 설정·멤버 관리 경로는 2026-12-09 ADM 구현).

**운영 (OPS, 09 §3·§5)** — 리버스 프록시에서 외부로 내보내지 않는다
| Method | Path | 설명 | ID |
|---|---|---|---|
| GET | `/health` | liveness. 의존성을 보지 않고 언제나 200 `HealthResponse { checks: {} }` | OPS |
| GET | `/health/ready` | readiness. postgres·redis·storage + 종료 중 아님, 하나라도 down이면 503 | OPS |
| GET | `/metrics` | Prometheus 텍스트. `Authorization: Bearer <WEAVE_METRICS_TOKEN>`만, 아니면(토큰 미설정 포함) 404 | OPS |

> Gateway(`:4001`)와 Worker(`:4002`, `WEAVE_WORKER_PORT`)도 `/health`·`/health/ready`·`/metrics`를 같은 규칙으로 낸다(접두어 `/api/v1` 없음). 📝 **보정(2026-12-09 OPS)**: `/health`는 원래 postgres·redis를 보고 503을 냈다. liveness가 의존성을 보면 DB 장애 때 모든 인스턴스가 재시작되므로 readiness로 나눴다(응답 모양은 같다).

**인증 / 계정 (AUTH)**
| Method | Path | 설명 | ID |
|---|---|---|---|
| POST | `/auth/signup` | 회원가입 | AUTH-01 |
| POST | `/auth/verify-email` | 이메일 인증 토큰 확인 | AUTH-01 |
| POST | `/auth/verify-email/resend` | 인증 메일 재발송 | AUTH-01 |
| POST | `/auth/login` | 로그인. Refresh 토큰은 쿠키로, Access 토큰은 본문으로. `timezone`(브라우저 시간대)을 보내면, 사용자가 `PATCH /me`로 시간대를 직접 고른 적이 없을 때(`users.preferences.timezoneManual`) 그 값으로 갱신한다 | AUTH-02, 06 |
| POST | `/auth/refresh` | 토큰 갱신(rotation). 교체 후 30초 안에 직전 토큰이 오면(여러 탭 동시 갱신) Access만 새로 주고 쿠키는 바꾸지 않는다 | AUTH-02 |
| POST | `/auth/logout` | 현재 세션 종료 | AUTH-02 |
| POST | `/auth/password/forgot` · `/auth/password/reset` | 비밀번호 재설정 | AUTH-03 |
| GET | `/auth/sso/{provider}/start` · `/callback` | SSO(OIDC) | AUTH-04 |
| GET · DELETE | `/me/sessions` · `/me/sessions/{id}` | 세션 목록, 개별 종료 | AUTH-05 |
| POST | `/me/sessions/revoke-others` | 현재 기기를 뺀 모든 세션 종료("다른 모든 기기에서 로그아웃") | AUTH-05 |
| GET · PATCH | `/me` | 내 프로필 `MeDto`(= `UserDto` + `locale`). `UpdateMeBody { name?, displayName?, title?, timezone?, locale?: 'ko'\|'en'\|null }` — `locale`은 UX-07 화면 언어(`null` = 브라우저 언어를 따른다, 기본 `'ko'`)이고 본인 전용이다(`UserDto`·bootstrap `users`·멤버 목록에 없다). 프로필 필드가 있으면 `user.updated`(워크스페이스 전체), `locale` 값이 바뀌면 `me.updated`(본인). `locale`만 바꾸면 `user.updated`는 내지 않는다. 로그인·refresh 응답의 `user`도 `MeDto` | AUTH-06, UX-07 |
| POST | `/me/avatar` · `/me/avatar/complete` | 아바타 업로드 준비 `{ size ≤5MB, mime: JPG/PNG/GIF/WebP }` → `{ uploadId, upload }` / 완료 `{ uploadId }` → `MeDto`. Worker가 정사각형 32/72/192px(EXIF 제거)를 만들고 `user.updated`(`avatarUrls`) | AUTH-06 |
| DELETE | `/me/avatar` | 아바타 지우기 → `MeDto` + `user.updated` | AUTH-06 |
| GET | `/avatars/{uid}/{version}/{32\|72\|192}.webp?exp=&sig=` | 아바타 이미지 (로그인 불필요, HMAC 서명 = uid·버전·크기·만료, 현재 버전만, 만료까지 캐시, IP당 분당 600번). `UserDto.avatarUrls`가 이 URL이다 | AUTH-06 |
| GET · PATCH | `/me/preferences` | 사용자 단위 설정 `UserPreferencesDto { notifySound, notifyShowPreview }` (테마·단축키는 클라이언트 로컬) | NOTI-03, 04 |
| GET · PATCH | `/workspaces/{wid}/me/notifications` | 워크스페이스별 알림 설정 `NotificationPrefsDto { notifyDefault, notifyThreads, keywords ≤20, emailNotify }`. 대화방별 덮어쓰기는 `PATCH /channels/{cid}/me` | NOTI-03, 06 |
| GET | `/push/vapid-public-key` | Web Push `applicationServerKey` | NOTI-04 |
| POST · DELETE | `/me/push-subscriptions` | 구독 등록(`PushSubscription.toJSON()` 그대로, 현재 세션에 묶임, 멱등) / 해제 `{ endpoint }` | NOTI-04 |
| POST | `/email/unsubscribe` | `{ token }` 이메일 알림 수신 거부 (로그인 불필요, HMAC 서명 토큰 `{uid}.{wid}.{sig}`, IP당 분당 30번). 서명이 틀리거나 멤버가 아니면 404 → 웹 `/unsubscribe/:token`은 전용 안내 문구. 토큰에는 만료가 없다(00 열린 질문) | NOTI-06 |
| POST | `/realtime/ticket` | WebSocket 접속용 일회성 티켓 발급 | RT-01 |

**워크스페이스 (WS / ADM)**
| Method | Path | 설명 | ID |
|---|---|---|---|
| GET · POST | `/workspaces` | 내 워크스페이스 목록(안 읽음 요약 `hasUnread`, `mentionCount` 포함) / 생성. 둘 다 사이드바에 보이는 대화방(활성 멤버십·숨기지 않음·보관 안 됨)만 센다. `hasUnread`는 음소거 대화방을 빼고, `mentionCount`는 음소거 대화방도 센다(멘션은 음소거를 뚫는다) | WS-01, 02 |
| GET · PATCH | `/workspaces/{wid}` | 조회 `WorkspaceDetailDto`(활성 멤버 누구나) / 설정 변경 `UpdateWorkspaceBody { name?, slug?, whoCanInvite?, whoCanCreateChannels?, maxFileSizeMb?(1~`LIMITS.fileMaxSizeMbMax`), defaultChannelIds?(공개·보관 안 된 채널, ≤20) }` → `WorkspaceDetailDto` + `workspace.updated`. 설정은 관리자, `slug`가 들어 있으면 소유자만(아니면 403). 바꾼 slug의 이전 값은 30일 동안 `workspace_slug_history`에 남아 다른 워크스페이스가 쓸 수 없다(409 `SLUG_TAKEN`). 이전 slug는 워크스페이스당 최근 3개만 남기고, slug 변경은 워크스페이스당 하루 5번(429). `whoCanInvite`를 `admins`로 바꾸면 일반 멤버가 만든 초대 링크를 폐기하고 이메일 초대는 둔다(03 §17 Q6 잠정). "관리자만"인 동안 관리자를 일반 멤버로 내리면 그 사람이 만든 링크도 폐기한다 | WS-05 |
| GET | `/workspaces/by-slug/{slug}` | slug → `ResolveSlugResponse { workspaceId, slug(현재), redirected }`. 이전 slug면 30일 동안 `redirected: true`로 새 slug를 알려준다(웹·딥링크가 새 URL로 바꾼다). 활성 멤버가 아니면 404. 웹 주소 `/s/{slug}/나머지`가 이 경로로 찾아 `/w/{wid}/나머지`(쿼리 유지)로 보내고, 데스크톱 딥링크도 목록에 없는 slug면 이 경로로 찾는다 | WS-05 |
| POST · DELETE | `/workspaces/{wid}/icon` · `/icon/complete` | 아이콘 업로드 준비 `{ size ≤5MB, mime: JPG/PNG/GIF/WebP }` → `{ uploadId, upload }` / 완료 `{ uploadId }` → `WorkspaceDetailDto`. Worker(`workspace_icon.process`)가 정사각형 32/72/192px을 만든 뒤 `workspace.updated` / 지우기 → `WorkspaceDetailDto` + `workspace.updated`. 관리자 | WS-05 |
| GET | `/workspace-icons/{wid}/{version}/{32\|72\|192}.webp?exp=&sig=` | 아이콘 이미지 (로그인 불필요, 아바타와 같은 HMAC 서명 방식·만료, IP당 분당 600번). `WorkspaceDto.iconUrls`가 이 URL이다 | WS-05 |
| GET | `/workspaces/{wid}/bootstrap` | 첫 화면 데이터(§6.3) | WS-02 |
| GET | `/workspaces/{wid}/members?q=&role=&status=&cursor=&limit=` | 관리자 화면 멤버 목록 → `ListMembersResponse { members: AdminMemberDto[], nextCursor }`. `AdminMemberDto { user, role, status, joinedAt, lastActiveAt, deactivatedAt }`. `q`는 이름·표시 이름·이메일, `status`는 `active\|deactivated\|left`(기본 active+deactivated), 이름순 커서. 관리자만(아니면 403) | ADM-01 |
| PATCH | `/workspaces/{wid}/members/{uid}` | `UpdateMemberBody { role: 'admin'\|'member' }` 또는 `{ status: 'active'\|'deactivated' }`(둘 중 하나) → `AdminMemberDto`. 역할은 소유자만, 비활성화·재활성화는 관리자(일반 멤버만)·소유자. 소유자는 비활성화·역할 변경 대상이 될 수 없고, 자기 자신도 안 된다(403). 비활성화 → `member.deactivated`(세션은 그대로, 그 워크스페이스만 막는다. 08 D-ADM02) / 재활성화 → `member.reactivated`(채널 멤버십은 그대로 남아 있어 복원된다) / 역할 → `member.role_changed` | ADM-01, 02 |
| POST | `/workspaces/{wid}/leave` | 나가기 → 204 + 채널마다 `channel.member_left` + `member.left`. 소유자는 409 `OWNER_MUST_TRANSFER`. 메시지·파일은 남는다. 다시 초대로 들어오면 일반 멤버로 시작한다(03 §17 Q7 잠정) | WS-06 |
| POST | `/workspaces/{wid}/transfer-ownership` | `{ userId, password }` → `WorkspaceDetailDto`(내 역할은 admin). 소유자만, 비밀번호가 틀리면 403 `PASSWORD_CONFIRMATION_FAILED`(사용자별 15분에 5번). 대상은 활성 멤버. 이전 소유자는 관리자가 된다. `member.role_changed` ×2 + `workspace.updated` | ADM-01 |
| POST | `/workspaces/{wid}/invites` | 이메일 초대 `CreateEmailInvitesBody { emails[] ≤50 }` → `{ invites, skipped }`. MailProvider로 발송(개발: Mailpit), 7일 유효. 권한은 `settings.whoCanInvite`. 허용 도메인(`WEAVE_INVITE_EMAIL_DOMAINS` ∩ 워크스페이스 허용 도메인) 밖 주소가 있으면 400 `INVITE_EMAIL_DOMAIN_NOT_ALLOWED`(`details.emails`). 같은 주소는 10분에 한 번만 다시 보내고(그 안에는 기존 초대를 돌려줌), 워크스페이스당 시간당 수신자 200명 | WS-03 |
| GET · POST | `/workspaces/{wid}/invite-links` | 초대 링크 목록(쓸 수 있는 것만) / 생성(201) `{ expiresIn: '1d'\|'7d'\|'30d'\|'never', maxUses: n\|null }` → `InviteLinkDto` | WS-03 |
| DELETE | `/workspaces/{wid}/invite-links/{id}` | 초대 링크 폐기 → 204 | WS-03 |
| GET · POST | `/invites/{token}` · `/invites/{token}/accept` | 초대 확인(`InvitePreviewDto`) · 수락(`AcceptInviteResponse`, 멱등). 로그인 필요. 없는 토큰 404, 만료·폐기·횟수 초과·이미 수락됨은 410 `INVITE_INVALID` — 단 **요청한 사람이 이미 그 워크스페이스의 활성 멤버면** 확인은 `alreadyMember: true`로, 수락은 같은 응답으로 200(수락 뒤 링크를 다시 연 경우). 이때 이메일은 본인 초대일 때만 보여준다, 다른 계정으로 이메일 초대 수락 403 `INVITE_EMAIL_MISMATCH`. 수락하면 `#general`·기본 채널 자동 참여 + `member.joined` | WS-03 |
| GET | `/workspaces/discover` | 이메일 도메인으로 참여할 수 있는 워크스페이스 | WS-04 |

**대화방 (CH)**: 모든 경로 앞에 `/workspaces/{wid}`가 붙는다.
| Method | Path | 설명 | ID |
|---|---|---|---|
| GET | `/channels?type=public&q=&sort=` | 채널 브라우저 | CH-03 |
| POST | `/channels` | 채널 생성 | CH-01 |
| GET · PATCH | `/channels/{cid}` | 조회 / 이름·주제·설명·공개범위 변경 | CH-02 |
| POST | `/channels/{cid}/archive` · `/unarchive` | 보관 / 보관 해제 | CH-05 |
| POST | `/channels/{cid}/make-private` | 공개 → 비공개 전환 (관리자). `#general`·보관된 채널 409, 이미 비공개면 409 `CONFLICT`. 시스템 메시지 `made_private` + `channel.updated`(멤버) | CH-02 |
| GET · POST | `/channels/{cid}/members` | 멤버 목록 / 추가 | CH-04 |
| DELETE | `/channels/{cid}/members/{uid}` | 내보내기 (자기 자신이면 나가기) | CH-04 |
| POST | `/channels/{cid}/join` | 공개 채널 참여 | CH-03 |
| PATCH | `/channels/{cid}/me` | 내 알림 설정, 음소거 `{ muted?, notify? }` → `channel.prefs_updated`(값이 바뀐 경우만). 활성 멤버가 아니면 404 | CH-08, NOTI-03 |
| POST | `/conversations/dm` | `{ userIds: [] }`. 같은 구성의 DM이 있으면 기존 DM을, 없으면 새로 만든다 | CH-06, 07 |

**메시지 / 스레드 / 리액션 (MSG / THR)**
| Method | Path | 설명 | ID |
|---|---|---|---|
| GET | `/channels/{cid}/messages?before=&after=&around=&limit=` | 루트 메시지 목록 | MSG-09 |
| POST | `/channels/{cid}/messages` | 전송 `{ clientMsgId, contentJson, threadRootId?, alsoSendToChannel?, fileIds?(≤10, M3) }`. 붙일 수 없는 파일(남의 것·업로드 전·실패·이미 붙음)은 409 `FILE_NOT_ATTACHABLE`. 파일만 보낼 때는 빈 문단 하나를 보낸다. 답글에 답글은 400 `THREAD_NESTING_NOT_ALLOWED`, `alsoSendToChannel`은 `threadRootId`가 있을 때만. 보낸 대화방·스레드의 임시 저장은 지운다 | MSG-01, THR-01, 03 |
| PATCH | `/messages/{mid}` | 편집. 읽기 전용 1:1 DM이면 403 `CONVERSATION_READ_ONLY` (전송·리액션 추가도 같다, §6.1) | MSG-05, CH-06 |
| DELETE | `/messages/{mid}` | 삭제 | MSG-06 |
| GET | `/messages/{mid}` | 단건 조회(링크 공유, 권한 검사) | MSG-11 |
| GET | `/messages/{mid}/replies?after=&before=&limit=` | 스레드 답글 → `ListRepliesResponse { root, replies, hasMoreBefore, hasMoreAfter, follow }`. 기본은 처음부터 50개 | THR-01 |
| PUT · DELETE | `/messages/{mid}/reactions/{emoji}` | 리액션 추가 / 취소 (멱등, 둘 다 200) → `ReactionResultDto { messageId, emoji, count, reactedByMe }`. `emoji`는 단축 이름(`EMOJI_SHORTCODE`). 종류 50개 초과 409 `REACTION_LIMIT_REACHED`. 참여하지 않은 공개 채널은 403, 볼 수 없는 대화방은 404. 사용자별 10초에 30번 | MSG-07 |
| GET | `/messages/{mid}/reactions/{emoji}/users?cursor=` | 리액션 누른 사람 → `{ userIds, total, nextCursor }` | MSG-07 |
| PUT · DELETE | `/threads/{rootId}/follow` | 팔로우 / 해제 → `ThreadFollowDto` + `thread_follow.updated`(본인, 값이 바뀐 경우만). 해제해도 행을 남겨 자동 팔로우가 다시 걸리지 않는다. 대화방 멤버만(공개 채널 비멤버 403) | THR-04 |
| GET | `/threads?cursor=&limit=` | 팔로우 중인 스레드, 마지막 답글 최신순 → `{ threads: ThreadListItemDto[], nextCursor, unreadCount }` | THR-05 |
| POST | `/channels/{cid}/read` | `{ seq }` 읽음 위치 갱신(앞으로만 이동) | NOTI-01 |
| POST | `/channels/{cid}/unread` | `{ seq }` 읽음 위치를 `seq - 1`로 지정(0 ~ `last_seq`로 맞춤, 뒤로도 감). 멘션은 복원하지 않음 | NOTI-01 |
| POST | `/threads/{rootId}/read` | `{ seq }` 스레드 읽음(앞으로만) → `ThreadReadStateDto` + `thread_read.updated`. 그 스레드의 멘션도 지우고 `read_state.updated`로 대화방 멘션 수를 알린다 | THR-05 |
| POST | `/read-all` | 워크스페이스 전체 읽음. 멘션 인박스를 비우고, 읽음 위치나 멘션 수가 실제로 바뀐 대화방만 응답·`read_state.updated`로 준다 | NOTI-01 |
| PUT · DELETE | `/channels/{cid}/draft` | 임시 저장 `{ threadRootId?, contentJson }` → `DraftDto` / 지우기 `?threadRootId=` → 204. 둘 다 `draft.updated`(본인) | MSG-10 |

**파일 (FILE)**: 모든 경로 앞에 `/workspaces/{wid}`가 붙는다.
| Method | Path | 설명 | ID |
|---|---|---|---|
| POST | `/files` | 업로드 준비 `PrepareUploadBody { name, size, mime }` → `{ file: FileDto(pending), upload: { method:'PUT', url, headers, expiresAt(15분) } }`. 크기가 워크스페이스 한도를 넘으면 413 `FILE_TOO_LARGE` | FILE-01 |
| POST | `/files/{fid}/complete` | 업로드 완료 → 객체·크기 확인 → `FileDto(processing)` + 후처리 작업. 없거나 크기가 다르면 409 `FILE_UPLOAD_INCOMPLETE` | FILE-01 |
| GET | `/files/{fid}` | `FileDto` (올린 사람, 또는 붙은 대화방을 읽을 수 있는 사람) | FILE-01 |
| DELETE | `/files/{fid}` | 첨부 삭제 (올린 사람·관리자) → 204 + 붙은 메시지의 `message.updated`. 본문 없는 메시지의 마지막 첨부는 409 `FILE_LAST_ATTACHMENT` | FILE-05 |
| POST | `/files/urls` | `{ items: [{ fileId, variant: original\|thumb_360\|thumb_720\|thumb_1440, download? }] ≤100 }` → `{ urls: [{ fileId, variant, url, expiresAt }] }`. 권한 검사 후 서명 URL(원본 5분, 썸네일 1시간). `download`·`attachmentOnly` 파일은 `Content-Disposition: attachment` | FILE-02, 03, 06 |
| GET | `/channels/{cid}/files?cursor=&limit=` | 대화방 파일 목록, 최신순 → `{ files: FileDto[], nextCursor }` | FILE-04 |

> 📝 **보정 (M3 계약)**: 처음에는 `GET /files/{fid}/download`·`/thumb/{size}`가 302로 서명 URL에 보내기로 했으나, `<img>`·다운로드 링크는 Bearer 헤더를 보낼 수 없어(Access 토큰은 메모리에만 있다) 인증할 수 없다. 그래서 API가 권한을 검사한 뒤 서명 URL을 **JSON으로** 주는 `POST /files/urls`(한 화면의 파일을 한 번에)로 바꿨다. 썸네일 URL은 1시간 동안 같은 값을 캐시해 쓴다.

**검색 / Activity / 상태**: `/search/*`, `/quick-switch`, `/activity`는 앞에 `/workspaces/{wid}`가 붙는다. `/me/*`는 사용자 단위라 붙지 않는다.
| Method | Path | 설명 | ID |
|---|---|---|---|
| GET | `/search/messages?q=&sort=relevance\|recent&cursor=&limit=20` | 메시지 검색 → `{ hits: [{ message, channel, highlights, isThreadReply }], nextCursor, resolved, issues, narrowedToRecent }`. 수식어는 서버가 `parseSearchQuery`로 다시 파싱하고 from:/in: 이름을 권한 안에서 ID로 해석한다. 검색어는 최근 검색어에 남는다. `cursor` 모양이 잘못되면 400 `VALIDATION_FAILED`. 본문 검색은 `SearchProvider`(§9)가 ID만 돌려주고 API가 권한을 다시 확인한다 | SRCH-01, 02, 05 |
| GET | `/search/files?q=&kind=` · `/search/channels?q=` · `/search/people?q=` | 탭별 검색 (파일명·형식 / 채널 이름·주제·설명 / 이름·표시 이름·직함). 커서 페이지 | SRCH-04 |
| GET · DELETE | `/search/recent` · `/search/recent?q=` | 최근 검색어 10개 / 하나 지우기 | SRCH-05 |
| GET | `/quick-switch?q=&limit=` | 빠른 전환기 서버 보강 결과 → `{ items: (channel \| user)[] }`. "최근 방문"은 클라이언트 로컬 | SRCH-03 |
| GET | `/activity?filter=all\|mentions\|reactions\|threads&cursor=&limit=` | Activity 목록 → `{ items: ActivityDto[], nextCursor, unreadCount }` | NOTI-02 |
| POST | `/activity/read` | `{ ids: [] }` 또는 `{ all: true }` → `{ ids \| null, unreadCount }` + `activity.read` | NOTI-02 |
| PUT · DELETE | `/me/status` | 상태 메시지 `{ emoji(단축 이름) \| null, text ≤100, expiresAt \| null }` → `MeDto` + `user.updated`. 만료 프리셋은 클라이언트가 사용자 시간대로 `expiresAt`을 계산 | PRES-03 |
| GET · PUT · DELETE | `/me/dnd` | 방해금지 상태 `DndDto` / 수동 설정 `{ until }`(프리셋은 클라이언트가 내 시간대로 계산) / 수동 해제. 시작·끝날 때 `user.updated`(`dndUntil`) | NOTI-05 |
| PUT | `/me/dnd/schedule` | `{ schedule: { mon: ["22:00","08:00"], … } \| null }` 요일별 시간대(내 시간대 기준), 전체 교체 | NOTI-05 |
| PUT | `/me/presence` | `{ manual: "away" \| "auto" }` → `PresenceDto` | PRES-01 |
| GET | `/sync?cursors={wid}:{seq},…` | 델타 동기화 REST 폴백 (§7.5). 워크스페이스 경로 밖(여러 워크스페이스를 한 번에) → `SyncResponse { workspaces: [{ wid, events(WS `event` 프레임과 같은 모양), cursor, hasMore, resyncRequired }] }`. 활성 멤버인 워크스페이스만 답하고(다른 커서는 무시), 커서를 안 보낸 워크스페이스는 현재 위치만. 워크스페이스마다 한 번에 500건까지 살펴보고, 응답 전체 이벤트 크기는 1MB(`LIMITS.syncResponseMaxBytes`)까지 — 남으면 `hasMore`. 사용자별 분당 120번 | RT-03 |

### 6.3 Bootstrap 응답
워크스페이스에 처음 들어올 때 **요청 한 번**으로 사이드바를 그릴 수 있도록 한다.
```jsonc
GET /api/v1/workspaces/{wid}/bootstrap
{
  "workspace": { "id": "...", "name": "...", "slug": "...", "iconUrl": "...", "iconUrls": {...}, "role": "admin", "ownerId": "...", "settings": {...} },  // ADM: WorkspaceDetailDto
  "me": { "userId": "...", "role": "admin", "manualAway": false },   // preferences·dnd는 M3
  "channels": [
    { "id": "...", "type": "public", "name": "general", "lastSeq": 1042,
      "lastReadSeq": 1040, "mentionCount": 1, "muted": false, "notify": "mentions",
      "dmUserIds": null, "readOnlyReason": null }   // CH-06 1:1 DM 상대가 비활성화·나감이면 "peer_deactivated" | "peer_left" (ChannelDto 공통 필드, GET /channels/{cid}·검색 결과에도)
  ],
  "users": [ /* 사이드바·DM에 필요한 최소 프로필 + 상태 메시지(statusEmoji/Text/ExpiresAt) */ ],
  "inactiveUsers": [ { "user": { "id", "name", "displayName", "avatarUrl", "avatarUrls" }, "status": "deactivated" } ],  // ADM: 비활성화·나간 멤버. 이름 표시 전용(비활성화된 사람만 "(비활성화됨)", 나간 사람은 표식 없음) 최소 필드(InactiveUserDto, 이메일·직함·상태 없음). 멘션 자동완성·DM 대상에는 넣지 않는다
  "threads": { "unreadCount": 3 },
  "activity": { "unreadCount": 2 },
  "drafts": [ { "channelId": "...", "threadRootId": null, "contentJson": {...}, "updatedAt": "..." } ],  // ✏️ 표시는 이 목록으로
  "notifications": { "notifyDefault": "mentions", "notifyThreads": "all", "keywords": [], "emailNotify": true },  // M3
  "limits": { "maxFileSizeMb": 100 },   // M3, 업로드 전에 클라이언트가 막는다
  "eventSeq": 88123          // 이 값부터 WebSocket 이벤트를 이어 받는다
}
```

---

## 7. 실시간(WebSocket) 프로토콜

### 7.1 연결 흐름
```
Client                      API                         Gateway                 Redis
  │ POST /realtime/ticket     │                             │                       │
  │──────────────────────────▶│ ticket(30초, 1회용) 저장 ──────────────────────────▶│
  │◀────── { ticket } ────────│                             │                       │
  │ WSS /ws?ticket=...  ───────────────────────────────────▶│ 티켓 검증·삭제 ──────▶│
  │                           │                             │ 세션·멤버십 로드        │
  │◀──────────────── hello { connectionId, heartbeatMs } ───│                       │
  │ subscribe { cursors: { wid: seq, ... } } ──────────────▶│ 빠진 이벤트 재전송      │
  │◀──────────────── event ... / ready ─────────────────────│ SUBSCRIBE ws:{wid}    │
```
- 토큰을 URL에 넣으면 프록시 로그에 남는다. 그래서 짧게 유효한 **일회용 티켓**을 쓴다.
- 핸드셰이크할 때 `Origin` 헤더를 검사한다(허용 목록만 통과). **Origin 헤더가 없는 연결은 운영(`NODE_ENV=production`)에서 거절**하고, 개발·테스트에서는 도구·스크립트 연결을 위해 허용한다(2026-12-08 결정). 데스크톱 앱은 호스팅된 웹 앱을 로드하므로 항상 Origin이 붙는다.

### 7.2 메시지 프레임
```jsonc
// 서버 → 클라이언트
{ "t": "event", "wid": "…", "seq": 88124, "type": "message.created", "data": { ... } }
{ "t": "ephemeral", "wid": "…", "type": "typing", "data": { "channelId": "…", "userId": "…", "threadRootId": null } }
{ "t": "ephemeral", "wid": null, "type": "presence", "data": { "userId": "…", "presence": "online" | "away" | "offline" } }
{ "t": "ephemeral", "wid": "…", "type": "notification", "data": NotificationPayload }    // NOTI-04, 사용자의 연결 중 한 곳에만
{ "t": "error", "code": "RATE_LIMITED", "message": "…", "frame": "typing" }   // frame이 없으면 subscribe에 대한 오류
{ "t": "ping" }

// 클라이언트 → 서버
{ "t": "pong" }
{ "t": "subscribe", "cursors": { "<wid>": 88123 } }
{ "t": "typing", "wid": "…", "channelId": "…", "threadRootId": null }   // 입력하는 동안 3초 간격
{ "t": "presence.watch", "userIds": ["…"] }        // 화면에 보이는 사용자만 구독, 보낼 때마다 전체 교체 (최대 500명)
{ "t": "focus", "state": "active" | "idle" | "hidden", "wid": "…", "channelId": "…",
  "clientType": "web" | "desktop", "notifyPermission": "granted" | "denied" | "default" }  // away 판단, 알림을 띄울 한 곳 고르기 (M3 필드는 선택)
```
- 계약: `ClientFrame`(`packages/shared/events/protocol.ts`), 서버 프레임 `ServerFrame`, ephemeral 페이로드 `EPHEMERAL_PAYLOADS`.
- `typing`: Gateway가 같은 워크스페이스의 그 대화방 멤버 연결에만 중계한다(보낸 사람 자신은 제외). 받은 쪽은 5초 동안 새 신호가 없으면 지운다(PRES-02).
- `presence.watch`: 보낼 때마다 목록 전체를 바꾼다. 새로 들어온 사용자는 현재 상태를 `presence` ephemeral로 바로 한 번 받는다(사이드바 DM 점, 프로필 카드, 멤버 목록).
- 한도: `typing`은 같은 (사용자, 대화방, 스레드)를 2.5초에 1건으로 합치고(조용히 버림), 사용자 전체로 10초에 20번. `presence.watch`는 사용자 전체로 10초에 10번. 넘으면 `error { code: 'RATE_LIMITED', frame }`.
- 사용자당 동시 연결은 10개까지. 넘으면 **가장 오래된 연결을 4008로 끊는다**(새 탭·재접속을 거절하면 사용자가 복구할 수 없으므로). 다른 게이트웨이의 연결은 `user:{uid}`의 `conn.evict` 신호로 끊는다. 클라이언트는 4008이면 자동 재접속하지 않는다.
- `error.frame`: 어느 프레임에 대한 오류인지. 클라이언트는 `subscribe`(또는 `frame` 없음)의 `RATE_LIMITED`에만 다시 구독한다.

> 📝 **보정 (M2 계약)**: 처음 예시에는 `typing`·`focus`·`ephemeral`에 `wid`가 없었다. 연결 하나로 여러 워크스페이스를 받으므로(RT-01) 워크스페이스를 명시하도록 바꿨다. 프레즌스는 사용자 단위라 `wid: null`이다.
- `event`: DB에 기록되는 이벤트. `seq`가 있고 다시 받을 수 있다.
- `ephemeral`: 입력 중 표시, 프레즌스, 알림(`notification`, M3). 기록하지 않고 다시 받을 수도 없다.

### 7.3 이벤트 카탈로그
| type | 전달 대상 | 데이터 요약 | 관련 ID |
|---|---|---|---|
| `message.created` | 대화방 멤버 (공개 채널이면 미리보기 중인 사람도) | 메시지 전체, `clientMsgId` | MSG-01 |
| `message.updated` | 대화방 멤버 | `message` (MessageDto 전체. `reactions`는 없다 → 기존 값 유지). M3: 첨부(`files`)의 처리 상태가 바뀌거나 첨부를 지워도 이 이벤트로 온다 | MSG-05, FILE-01, 05 |
| `message.deleted` | 대화방 멤버 | `message, hard` (`hard=false`면 답글이 있어 placeholder로 남는다) | MSG-06 |
| `reaction.added` / `reaction.removed` | 대화방 멤버 | `messageId, channelId, threadRootId, emoji, userId, count`(이 이모지의 권위 있는 총 개수) | MSG-07 |
| `thread.updated` | 대화방 멤버 | `rootId, channelId, replyCount, replyParticipantIds(≤5), lastReplyAt, lastReplySeq` | THR-02 |
| `channel.created` / `channel.updated` / `channel.archived` / `channel.unarchived` | 공개 채널이면 워크스페이스 전체, 비공개면 멤버 | 채널 메타. `channel.updated`는 1:1 DM 상대가 비활성화·재활성화·나가기·재가입할 때도 그 DM 멤버에게 간다(`channel.readOnlyReason`이 바뀜, 상태를 바꾼 트랜잭션에서 기록) | CH-01, 02, 05, CH-06 |
| `channel.member_joined` / `channel.member_left` | 대화방 멤버 + 해당 사용자 | `channel, userIds` | CH-04 |
| `read_state.updated` | **본인의 다른 기기** | `channelId, lastReadSeq, mentionCount` (권위 있는 값. "안 읽음으로 표시"로 뒤로 갈 수 있다). M2: Worker가 멘션을 `mention_inbox`에 넣거나 스레드 읽음으로 지울 때도 이 이벤트로 멘션 수를 알린다 | NOTI-01, MSG-03 |
| `channel.prefs_updated` | 본인 | `channelId, muted, notify` | CH-08 |
| `thread_follow.updated` | 본인 | `rootId, following, lastReadReplySeq` | THR-04 |
| `thread_read.updated` | 본인 | `rootId, channelId, lastReadReplySeq, unreadThreadCount` (권위 있는 값) | THR-05 |
| `activity.created` | 본인 | `activity, unreadCount`. 리액션 묶음이 갱신되면 같은 `activity.id`로 다시 온다(덮어쓴다) | NOTI-02 |
| `activity.read` | 본인 | `ids \| null(전부), unreadCount` (권위 있는 값) | NOTI-02 |
| `draft.updated` | 본인 | `channelId, threadRootId, draft \| null` | MSG-10 |
| `me.updated` | 본인 (활성 멤버인 워크스페이스마다 하나씩, 값은 같다) | `locale: 'ko' \| 'en' \| null` (UX-07 본인 전용 설정. 받은 값으로 덮어쓴다) | UX-07 |
| `user.updated` | 워크스페이스 전체 | `user` (프로필, 상태 메시지 `statusEmoji/Text/ExpiresAt`. 만료로 지워질 때도. M3: `avatarUrls`, 방해금지 `dndUntil`의 시작·끝) | AUTH-06, PRES-03, NOTI-05 |
| `member.joined` | 워크스페이스 전체 | `user` (초대 수락으로 새 멤버) | WS-03 |
| `member.deactivated` | 워크스페이스 전체 (대상 본인 포함) | `userId`. Gateway는 대상 사용자의 연결에 이 이벤트까지 보낸 뒤 그 워크스페이스 구독을 뺀다(연결은 유지, 이 이벤트가 본인에게는 "워크스페이스에서 빠짐" 신호). 웹은 사용자를 "(비활성화됨)"으로 표시하고 멘션 자동완성·DM 대상에서 뺀다(시스템 메시지 문장에는 표식 없이 이름만). `member.left`로 나간 사람은 대상에서만 빼고 표식은 붙이지 않는다(WS-06) | ADM-02 |
| `member.reactivated` | 워크스페이스 전체 | `user, role` | ADM-02 |
| `member.role_changed` | 워크스페이스 전체 | `userId, role` (역할 변경, 소유권 이전) | ADM-01 |
| `member.left` | 워크스페이스 전체 (나간 본인 포함) | `userId`. Gateway는 나간 사람의 연결에서 그 워크스페이스 구독을 뺀다 | WS-06 |
| `workspace.updated` | 워크스페이스 전체 | `workspace: WorkspaceInfoDto` (이름, slug, 아이콘, `ownerId`, `settings`) | WS-05, ADM-01 |
| ~~`notification`~~ | – | **기록 이벤트가 아니다.** ephemeral `notification`(§7.2)으로 한 연결에만 보낸다 | NOTI-04 |
| `session.revoked` | 해당 세션 | Gateway가 그 세션의 연결을 닫는다(4001). **기록하지 않는 개인 신호**라 `events`·`EVENT_PAYLOADS`(27종)에 없고 클라이언트에 이벤트 프레임으로 가지 않는다(`publisher.signalUser`). ADM-02 비활성화로는 `deactivationRevokesSessions`를 켜거나 활성 워크스페이스가 하나도 남지 않을 때만 | AUTH-05, ADM-02 |

> 📝 **보정 (M3 계약)**: 파일 처리 결과는 새 `file.updated` 대신 `message.updated`로 알린다. 첨부는 메시지의 일부이고 대화방 멤버 전원이 같은 화면(메시지 카드)을 고쳐야 하므로 같은 이벤트·같은 audience가 맞다. 아직 메시지에 붙지 않은 파일은 올린 사람만 관심이 있으므로 `complete` 응답과 `GET /files/{fid}`로 충분하다.
> 알림(`notification`)은 기록하지 않는 ephemeral로 바꿨다. 기록 이벤트는 그 사용자의 모든 연결에 가고 재연결하면 다시 오는데, 알림은 한 곳에만 한 번 띄워야 하고 오래된 알림을 다시 띄우면 안 된다(NOTI-04, NOTI-05).

### 7.4 이벤트 발행 파이프라인
```
API 트랜잭션
  ├─ 도메인 데이터 쓰기 (messages, reactions …)
  ├─ workspace_event_counters UPDATE … RETURNING last_seq   ← 트랜잭션 마지막에 실행해서 락을 잡는 시간을 줄인다
  ├─ events 테이블 INSERT (workspace_id, seq, type, audience, payload)
  └─ COMMIT
        │
        ▼ (커밋 후)
  Redis PUBLISH  ws:{workspaceId}   ← 기록된 모든 이벤트 (개인 이벤트 read_state 등도 여기로. audience로 거른다)
                 user:{userId}      ← 기록하지 않는 개인 신호만 (session.revoked)
        │
        ▼
  Gateway: 워크스페이스 채널을 구독한다. 워크스페이스의 모든 이벤트를 받으므로 seq가 연속인지 직접 검사한다
           - 구멍이 생기면 **구멍을 처음 본 때부터** 500ms 뒤 DB events에서 빠진 구간을 읽어 채운다 (이벤트가 와도 타이머를 다시 걸지 않는다)
           - 정렬기를 처음 만들 때(재시작 직후 첫 구독), 구독 연결이 다시 붙었을 때, 5초마다: DB 카운터와 비교해 뒤처졌으면 메운다
           - seq 순서대로 정렬한 다음, 연결별로 권한을 걸러서 보낸다
           - audience가 channel이면 연결의 사용자가 그 채널 멤버인지 메모리 캐시로 확인
           - 멤버십 캐시는 channel.member_* 이벤트로 갱신
```
- `audience` 필드: `{ kind: "workspace" }`, `{ kind: "channel", channelId }`, `{ kind: "user", userId }`
- **발행이 유실되는 경우**: 커밋은 됐는데 PUBLISH 전에 프로세스가 죽을 수 있다. 이때 **Gateway**가 seq 구멍으로 유실을 감지하고 DB에서 보충한다. 클라이언트는 권한으로 걸러진 이벤트만 받으므로 seq가 건너뛰는 게 정상이다. 그래서 구멍 감지는 클라이언트가 아니라 Gateway의 책임이다. 추가로 Worker가 1초마다 `published_at IS NULL`인 이벤트를 다시 보내는 보조 장치를 둔다.
- **Gateway 보충 규칙 (2026-12-09 안정화 QA 보정, `rt-chaos.test.ts`)**:
  - 📝 **보정 1**: 예전에는 이벤트가 올 때마다 500ms 타이머를 다시 걸어, 500ms보다 자주 이벤트가 오는 바쁜 워크스페이스에서 구멍 보충이 트래픽이 멈출 때까지 미뤄졌다(빠진 이벤트 뒤의 모든 이벤트가 붙잡힘). 이제 타이머는 구멍을 처음 본 때부터 재고, 구멍이 메워지면 끈다.
  - 📝 **보정 1a**: 정렬기는 그 워크스페이스의 첫 구독 때 DB `last_seq`로 만든다. 예전에는 정렬기가 없는 워크스페이스의 PUBLISH를 버려서, 구독이 `last_seq`를 읽은 뒤 정렬기를 만들기 전에 발행된 이벤트가 다음 이벤트가 올 때까지(QA에서 34~42초) 전달되지 않았다. 이제 정렬기를 **만든 뒤** 카운터를 다시 읽어 그 사이를 DB에서 메운다(그 뒤 PUBLISH는 정렬기가 받는다). 근거 `test/realtime/rt02-sequencer-start.test.ts`.
  - 📝 **보정 2**: Redis 구독 연결이 끊겼다 붙으면 그 사이 PUBLISH는 사라진다. 예전에는 다음 이벤트가 구멍을 드러낼 때까지 기다렸다. 이제 다시 구독이 끝난 뒤(ioredis `ready`는 PSUBSCRIBE를 다시 보내기 전에 나오므로 한 틱 뒤 같은 연결의 PING 응답을 기다린다) 정렬기마다 DB 카운터와 비교해 메운다.
  - 안전망: 5초마다 구독자가 있는 워크스페이스의 카운터와 정렬기 위치를 비교하고, 500ms 뒤에도 뒤처져 있으면(PUBLISH가 오는 중인 것과 구분) 메운다. 마지막 이벤트의 PUBLISH만 빠진 경우(다음 이벤트가 없음)도 늦어도 약 5.5초 안에 간다. 보충 한 번은 2,000건까지 읽고 남으면 이어서 읽는다.
  - DB에서 읽은 이벤트와 늦게 온 PUBLISH가 겹치면 정렬기가 `seq < next`로 버린다(중복 없음).
  - 📝 **보정(2026-12-09 보안 검토 L6)**: 메울 구간이 재전송 한도(`MAX_REPLAY` 1만 건)보다 크면 DB에서 읽지 않는다. 정렬기를 그 구간 뒤로 옮기고, 그 구간을 받지 못한(커서가 구간 끝보다 앞인) 구독자에게 `resync_required`를 보낸다(이미 구간 뒤의 커서로 붙은 연결은 보내지 않는다)(재연결의 1만 건 규칙과 같다, §7.5 4). 근거 `test/realtime/rt02-gap-too-large.test.ts`.
- `events` 테이블은 **48시간만 보관**한다(일 단위 파티션, 오래된 파티션은 DROP).

> 📝 **03 요구사항 보정**: RT-02는 원래 "사용자별 `event_seq`"였는데, 이 설계에서는 **워크스페이스별 seq와 클라이언트의 워크스페이스별 커서**로 구현한다. 사용자마다 이벤트를 따로 쓰면(fan-out on write) 쓰기량이 멤버 수에 비례해 늘어나기 때문이다. 순서 보장과 유실 복구라는 목적은 같다. 03 문서의 RT-02와 RT-03은 이에 맞게 수정했다.

### 7.5 델타 동기화 (RT-03)
1. 클라이언트는 워크스페이스별로 마지막으로 적용한 `seq`를 기억한다.
2. 다시 연결하면 `subscribe { cursors }`를 보낸다. Gateway는 커서 이후 이벤트를 DB에서 500건씩 나눠 읽어, 권한으로 걸러서 보낸 뒤 `ready`를 보낸다. 권한은 **현재** 멤버십으로 거르되, 나 자신이 대상인 `channel.member_joined`/`member_left`는 현재 멤버십과 무관하게 보낸다(끊긴 동안 나간 채널을 사이드바에서 지울 수 있도록).
   - 한 연결의 subscribe는 차례대로(직렬) 처리하고, 10초에 5번을 넘으면 `error { code: 'RATE_LIMITED' }`를 보내고 그 프레임은 무시한다. 새 워크스페이스에 들어가 bootstrap을 받을 때 다시 구독하는 것은 정상 동작이다.
3. 연결이 살아 있는 동안 생긴 구멍은 Gateway가 메운다(§7.4). 클라이언트는 받은 이벤트 가운데 가장 큰 `seq`를 커서로 저장하기만 한다. `GET /sync?cursors=`는 WebSocket 연결을 쓸 수 없을 때(프록시 문제 등) 쓰는 폴백이다. 범위·권한 필터·resync 판정은 Gateway 재전송과 **같은 코드**(`realtime/replay`)를 쓴다. 다만 요청 사이에 상태를 들고 있지 않아 페이지(500건)마다 현재 멤버십에서 다시 거른다 — Gateway보다 더 보낼 수 있는 경우는 지금 멤버인 대화방의 이벤트뿐이다(03 §17 Q8과 같은 성격 — M4 QA에서 멤버가 아니던 기간의 메시지 이벤트도 보내는 것을 실제로 확인했다. ADM에서 **하한을 두지 않는 것**을 잠정 기본값으로 정했다: `PROVISIONAL.replayJoinLowerBound=false`, 08 D-Q8). 응답 하나는 워크스페이스마다 500건, 전체 이벤트 JSON 합계 1MB(`LIMITS.syncResponseMaxBytes`)를 넘기기 전에 멈추고 `hasMore`로 알린다(이벤트 하나가 1MB를 넘어도 응답마다 최소 한 건은 보내 진행을 보장). 클라이언트는 `hasMore`면 받은 `cursor`로 곧바로 다시 부른다.
   - 클라이언트 폴백 규칙(2026-12-09 구현 중 결정, `apps/web/src/realtime/socket.ts`): WebSocket 연결이 **연속 3번** 실패하면 시작해 **15초**마다 부른다. 한 차례에 `hasMore`를 따라 **최대 10페이지**(서버 한도 분당 120번보다 훨씬 적다), 이벤트는 WS `event` 프레임과 같은 처리기(seq ≤ 커서는 버림), 응답 `cursor`로 커서를 옮기고, `resyncRequired`면 bootstrap을 다시 불러온다. WebSocket이 다시 열리면(`ready`) 멈춘다 (03 §13 RT-03).
   - 연속 실패 수는 `onopen`이 아니라 **`ready`를 받았을 때만** 0으로 돌린다. 열리자마자(ready 전) 끊기는 연결도 실패로 세어 백오프가 늘고 폴백이 시작된다.
   - 📝 보정(2026-12-09): M4 QA에서 `onopen`에 실패 수를 지우면 "열리자마자 끊김"이 반복될 때 폴백이 영영 시작되지 않는 버그를 찾아 `ready` 기준으로 바꿨다(`tests/e2e/specs/m4-sync.spec.ts`).
4. 커서가 보관 기간(48시간) 밖이거나 따라잡을 이벤트가 1만 건을 넘으면 `resync_required`를 보낸다. 클라이언트는 bootstrap을 다시 불러오고 TanStack Query 캐시를 무효화한다.
   - **커서가 서버의 현재 `last_seq`보다 크면**(정상 운영에서는 생길 수 없다 → DB 복구·손실 있는 장애 조치로 seq가 되감김)도 `resync_required`(`/sync`는 `resyncRequired: true`, `cursor`는 서버 위치)를 보낸다. 그대로 두면 새 이벤트가 클라이언트가 가진 seq를 다시 써서 중복으로 버려진다(조용한 유실). 판정은 `replayStart`의 `ahead`, 메트릭 `weave_cursor_ahead_total{path}`, warn 로그(09 §6.1).
   - 오탐이 없는 근거(2026-12-09 OPS 결정): 이벤트 seq는 카운터 증가와 같은 트랜잭션에서 정해지고 모든 전달(PUBLISH·재전송·`/sync`)은 **커밋 뒤**에만 한다. 클라이언트가 커서 N을 가졌다면 N은 이미 커밋됐고, 서버는 subscribe·`/sync` 요청을 **받은 뒤** primary에서 새 문장(READ COMMITTED)으로 카운터를 읽으므로(`loadViewerScopes`) 반드시 ≥ N을 본다. Gateway는 정렬기 위치(`next − 1`)와의 큰 값과 비교한다. 따라서 별도 잠금이 필요 없고, 지켜야 할 조건은 **이 값을 읽기 복제본·캐시·요청 전 스냅샷에서 가져오지 않는 것**이다(읽기 복제본으로 옮기는 Phase 2 작업 때 주의). 근거 테스트 `test/realtime/rt03-cursor-ahead.test.ts`(빠른 발행 중 방금 받은 seq로 재구독·`/sync`해도 resync 없음).
5. 메시지 목록 캐시는 `channel_seq` 기준으로 병합한다. 같은 `id`는 덮어쓰고, 비어 있는 구간은 화면에 다시 보일 때 불러온다.
6. 끊긴 사이 빠진 워크스페이스(ADM-02 비활성화·WS-06 나가기): Gateway는 지금 멤버인 워크스페이스만 구독하므로 그 `member.deactivated`/`member.left`를 다시 보내지 않는다. 웹은 `ready.cursors`에 없는 **불러온** 워크스페이스마다 bootstrap을 다시 받아 확인하고, 404·403이면 빠진 것으로 처리한다(레일에서 빼고, 보고 있었으면 다른 워크스페이스로 옮기고 안내, 그 wid의 쿼리·전송 대기열·파일 URL 캐시를 버림). 새로고침 뒤 bootstrap이 404·403이어도 일반 오류 화면 대신 같은 처리를 한다.
   - 📝 보정(2026-12-09, 웹 보안 검토): 계약 변경 없이 클라이언트에서 메운다(`socket.ts` `onMissingWorkspaces`, `features/shell/useWorkspaceExit.ts`).
7. 본인 설정(`me.updated`, UX-07 `locale`): 개인 이벤트라 워크스페이스 스트림에 기록되므로(05 §3.7) 끊긴 사이 다른 기기에서 언어를 바꿨어도 재연결 재전송·`/sync`로 받는다. 활성 워크스페이스마다 하나씩 같은 값이 오므로 웹(`lib/languageSync.ts` `applyServerLocale`)은 값이 바뀐 첫 번째만 반영하고, 해석한 언어가 화면 언어와 다를 때만 다시 불러온다. 로그인·refresh 응답의 `user.locale`도 같은 처리를 거친다.

### 7.6 낙관적 전송 흐름 (MSG-01, RT-05)
```
1. 사용자가 Enter를 누르면 clientMsgId를 만들고, 로컬 스토어에 status=pending으로 추가해 바로 보여준다
2. POST /messages 호출 (오프라인이면 IndexedDB 대기열에 넣는다)
3-a. 201 응답 → 로컬 항목을 서버 메시지(id, seq)로 바꾸고 status=sent
3-b. 그 전에 WS로 message.created(clientMsgId 일치)가 먼저 오면 → 같은 방식으로 교체 (응답은 무시)
3-c. 실패 → status=failed, [재전송]을 누르면 같은 clientMsgId로 다시 보낸다 (서버가 중복 제거)
```

### 7.7 Gateway 운영
- 연결 하나당 메모리 예산은 약 50KB다. 2,000명이 기기 2개씩 쓴다고 보면 약 4,000 연결이고, Gateway 1대로 충분하다. 가용성을 위해 2대로 운영한다.
- 30초마다 heartbeat를 보내고, 응답이 2번 연속 없으면 연결을 끊는다(RT-06).
- 같은 주기에 연결들의 세션을 한 번에 확인한다(Redis `revoked:{sid}` + DB `sessions` 폐기·만료). `session.revoked` 신호를 놓쳐도 한 주기 안에 끊긴다(코드 4001). 연결을 등록한 직후에도 한 번 확인한다.
- 요청 로그는 Fastify 기본 로그를 끄고 직접 남긴다. URL의 초대 토큰(`/invites/{token}`)과 쿼리의 `ticket`·`token` 값은 `[redacted]`로 바꾼다.
- 연결 하나의 처리 오류는 그 연결만 끝낸다(업그레이드 중 503, 연결 후 1011). 처리되지 않은 Promise 거부는 로그만 남기고 프로세스를 유지한다.
- 배포·종료할 때 열린 연결을 **1012 Service Restart**로 닫는다(재접속 힌트). 클라이언트는 백오프 없이 0~5초 사이 랜덤 시간 뒤에 다시 연결해서 접속이 한꺼번에 몰리지 않게 한다. 종료 중인 게이트웨이는 새 업그레이드를 503으로 거절하고, 3초까지 close 응답을 기다린 뒤 남은 연결을 끊는다(09 §3.2).
  - 📝 2026-12-09 OPS 점검: 서버는 1012를 보낸다(`ops.test.ts` "OPS-SHUTDOWN gateway…").
  - 웹(RT-04, `apps/web/src/realtime/socket.ts`, 2026-12-09): 1012면 0~5초 랜덤 뒤 다시 붙고 연속 실패 수(백오프·`/sync` 폴백 기준)에 넣지 않는다. 1012 뒤 5초 동안은 다시 붙는 중이어도 "연결 중…" 배너를 띄우지 않고, 5초 안에 붙지 못하면 그때 띄운다. ready 없이 1012가 연속 3번을 넘으면 보통 백오프(지터 포함 0.5~1 → 1~2 → 2~4 → 4~8초 … 최대 30초, 3번 실패 뒤 `/sync`)로 돌아간다. 테스트 `socket.test.ts` "RT-04 게이트웨이 재시작(1012)"

---

## 8. 기능별 처리 흐름

### 8.1 인증 / 세션
```
로그인 성공
 ├─ sessions INSERT (id, user_id, device, refresh_hash, expires_at)
 ├─ Refresh 토큰 → Set-Cookie (HttpOnly, Secure, SameSite=Lax, Path=/api/v1/auth)
 └─ Access JWT (15분, claims: sub, sid) → 응답 본문 → 클라이언트는 메모리에만 보관

요청할 때마다
 └─ JWT 검증 → Redis에서 revoked:sid 조회 (O(1)) → 폐기된 세션이면 401

세션 폐기 (로그아웃 / 비밀번호 재설정 / 비활성화)
 ├─ sessions.revoked_at 기록 → Redis SET revoked:{sid} (TTL 15분, Access 토큰 수명과 같음)
 └─ PUBLISH user:{uid} session.revoked → Gateway가 해당 연결 종료
```
- 비활성화(ADM-02)는 **워크스페이스 단위**로 막는다. 해당 워크스페이스 접근만 막고 계정 자체는 그대로 둔다. 권한 가드가 멤버십 상태를 확인하고, Gateway는 `member.deactivated`를 받으면 그 사용자의 연결에 이 이벤트(`userId` = 본인)를 보낸 뒤 그 워크스페이스 구독을 뺀다. **연결은 닫지 않는다**(그 워크스페이스만 구독하던 연결도 마찬가지) — 본인 대상 `member.deactivated`가 클라이언트에게 "그 워크스페이스에서 빠짐" 신호다. 잠정 기본값(08 D-ADM02)으로 **세션은 폐기하지 않는다**: 멀티 워크스페이스(MVP)라 다른 워크스페이스는 계속 쓸 수 있어야 하기 때문이다. 그 워크스페이스의 REST는 `WorkspaceGuard`가 404, 재전송·`/sync`·알림은 `status='active'` 조건이 막는다. 기본값은 `apps/server/src/common/defaults/provisional.ts`(`deactivationRevokesSessions`, 켜면 모든 세션 폐기 → 4001) 한 곳에 있다. 단, 비활성화로 **활성 워크스페이스가 하나도 남지 않으면** 그 사용자의 세션을 모두 폐기한다(`revokeSessionsWhenNoActiveWorkspace`, 보안 검토). **계정 수준 차단(퇴사)은 Entra(IdP) 비활성화로 한다.** 비활성화·나가기 이벤트를 받으면 Gateway는 양쪽(빠진 사람이 보던 동료, 동료가 보던 빠진 사람)의 `presence.watch` 목록을 현재 멤버십으로 다시 거른다.
> 📝 **보정 (2026-12-09 ADM)**: 처음 잠정안은 세션까지 폐기했으나, 다른 워크스페이스에서도 로그아웃되어 ADM-02("그 워크스페이스" 차단)와 맞지 않아 바꿨다.
- 채널 멤버십(`channel_members`)은 비활성화해도 지우지 않는다. 그래서 재활성화하면 이전 채널 멤버십이 그대로 돌아온다. 그동안 알림·이메일·푸시·멘션·DM 열기·채널 멤버 목록·검색(사람)·프레즌스·`/sync`·재전송은 모두 `workspace_members.status = 'active'`로 거른다.
- 나가기(WS-06)는 DM을 뺀 채널 멤버십을 `left_at`으로 끝낸다(다시 들어오면 `#general`·기본 채널만 자동 참여).
- CSRF(ADM-04): Refresh 쿠키는 `HttpOnly`, `Secure`(운영 필수), `SameSite=Lax`, `Path=/api/v1/auth`. 쿠키를 쓰거나 만드는 `/auth/login`·`/auth/refresh`는 `Origin`(없으면 `Sec-Fetch-Site`)이 허용 목록(웹 origin)이 아니면 403, 운영에서는 둘 다 없어도 403. 그 밖의 API는 Bearer 헤더만 받으므로 CSRF 대상이 아니다. 운영이 아닌 환경(개발·테스트)은 신뢰하는 환경으로 보고 루프백 origin(`http://localhost:*`, `127.0.0.1`)도 받는다. 운영에서는 `WEAVE_EXTRA_WEB_ORIGINS`(개발 VM 프록시용)를 설정하면 기동하지 않는다.
- 소유권 이전은 비밀번호를 다시 확인한다(`PasswordLoginService.confirm`, 사용자별 `rl:reauth:{uid}` 15분에 5번). Entra 연결 뒤에는 OIDC 재인증(`prompt=login`)으로 바꾼다.
- Refresh 토큰 재사용이 감지되면(이미 교체된 토큰으로 요청이 오면) 해당 세션 계열 전체를 폐기한다. 단, 여러 탭이 같은 쿠키로 거의 동시에 갱신하는 경우를 위해 **직전 토큰은 교체 후 30초 동안** 받아 준다(`sessions.prev_refresh_token_hash`, `rotated_at`). 이때는 세션을 그대로 두고 Access만 새로 발급하며 쿠키는 바꾸지 않는다(이 브라우저는 이긴 탭이 받은 새 쿠키를 이미 공유한다). 두 번 이상 지난 토큰이나 30초가 지난 직전 토큰은 재사용으로 본다.
- 로그인 잠금(AUTH-02): 이메일별 Redis 카운터 `rl:login-email:{sha256(email)}`를 argon2 검증 **전에** INCR해서 판정한다. 5회를 넘는 시도는 검증 없이 `423 ACCOUNT_LOCKED`(Retry-After), 5번째 실패부터 15분, 성공하면 초기화. 동시에 많이 보내도 비밀번호는 5번까지만 확인된다. 없는 이메일도 같은 카운터·같은 응답을 쓰고, 어떤 경우든 argon2 검증을 한 번 해서 응답 시간으로 계정 존재가 드러나지 않게 한다.
- SSO는 OIDC Authorization Code + PKCE로 한다. `AuthProvider` 인터페이스는 `getAuthorizeUrl()`과 `exchangeCode()` 두 가지다.

### 8.2 권한 모듈
```ts
// apps/server/src/common/permission
can(actor, action, resource): Promise<boolean>
// actor: { userId, workspaceId, role, membershipStatus }
// action: 'channel.read' | 'channel.post' | 'channel.rename' | 'message.delete' | ...
```
- 03 §12 권한 매트릭스를 **코드로 된 정책 테이블 하나**로 옮기고, 같은 테이블로 테스트를 생성한다.
- 채널 접근 가능 여부(`channel.read`)는 요청마다 DB로 확인한다. **권한 캐시는 두지 않는다**: 11주차 k6 부하(2,000 연결, 초당 50건)에서 캐시 없이 전달 지연 p95 106ms로 목표를 지켰고, CPU 경합 때 병목도 권한 확인이 아니라 이벤트 카운터 잠금이었다(02 §4.1, 09 §7.6).
- 📝 보정(2026-12-09): 처음에는 Redis `acl:{wid}:{uid}` 캐시(60초)를 두기로 했으나 M3·안정화 측정에서 필요 없어 넣지 않았다. 캐시를 무효화하는 경로가 늘수록 권한 누락 위험이 커지기 때문이다(05 §4.4).

### 8.3 파일 업로드 (FILE-01 ~ 06)
```
Client ─POST /files {name,size,mime}─▶ API: 크기·권한 검사 → files INSERT(status=pending)
       ◀─ { file, upload: { url(Presigned PUT, 15분), headers } } ─
Client ─PUT uploadUrl (진행률 표시)──▶ Storage (업로드 키 ws/{wid}/uploads/{fid}, Content-Type·Content-Length 서명)
Client ─POST /files/{id}/complete──▶ API: 업로드 키 크기 확인 → 불변 키(…/original)로 복사 → 업로드 키 삭제 → status=processing → 작업 등록
Worker: 불변 키 크기를 다시 확인(다르면 failed) → 앞부분 바이트로 실제 MIME 판별(file-type) → 이미지면 sharp로 썸네일 생성(360/720/1440) + EXIF 제거
        → width/height 기록 → status=ready(실패하면 failed) → (메시지에 붙어 있으면) message.updated 이벤트
Client: 메시지를 보낼 때 fileIds를 함께 보낸다 → 서버가 소유자와 status(processing·ready)를 검증하고 메시지에 연결한다
        (처리가 끝나기 전에 보내도 된다. 끝나면 message.updated로 썸네일이 채워진다)
Client: 화면에 보일 파일의 서명 URL을 POST /files/urls로 한 번에 받는다 (원본 5분, 썸네일 1시간)
```
- 키 구조: 업로드 `ws/{workspaceId}/uploads/{fileId}` → 불변 `ws/{workspaceId}/files/{fileId}/original`, `.../thumb_360.webp`. 업로드 URL은 만료(15분)까지 다시 쓸 수 있으므로, 확인을 마친 파일은 브라우저가 쓸 수 없는 키로 옮긴다. 그 사이 다시 올린 업로드 키는 정리 작업이 지운다. Worker는 크기 상한을 두고 읽는다(이미지 50MB, 아바타 5MB).
- 업로드한 뒤 24시간 안에 메시지에 붙지 않은 파일은 Worker가 정리한다.
- 다운로드·썸네일은 항상 API(`POST /files/urls`)가 권한을 검사한 뒤 서명 URL을 준다(원본 5분, 썸네일 1시간 — 브라우저 캐시를 위해 같은 URL을 재사용). SVG·HTML 등 `attachmentOnly` 파일은 항상 `Content-Disposition: attachment`(FILE-06).
- Worker 분류(FILE-06): 미리보기 종류는 **판별한 실제 형식**(`file-type`, 앞 4KB)으로만 정한다 — `image/jpeg·png·gif·webp`→image, `application/pdf`→pdf, `video/mp4·webm`→video, 나머지 none. 실행 파일로 판별되거나 SVG·HTML·XML(선언 형식·확장자 포함)이면 `attachmentOnly`(미리보기 없음, 항상 `attachment`, 원본 Content-Type은 `application/octet-stream`). 50MB 초과·1억 픽셀 초과 이미지는 썸네일을 만들지 않는다. 디코딩 실패는 `failed`(파일 카드로 표시).
- 아바타(AUTH-06)는 `files`에 `purpose=avatar`·`workspace_id=NULL`로 올리고, Worker(`avatar.process`)가 실제 형식을 확인한 뒤 정사각형 32/72/192px webp를 `users/{uid}/avatar/v{버전}/{크기}.webp`로 만든다(이전 버전은 지운다).
  `UserDto.avatarUrls`는 스토리지 서명 URL이 아니라 **API 경로 + HMAC 서명**(`/avatars/{uid}/{버전}/{크기}.webp?exp=&sig=`)이다. `<img>`가 그대로 쓸 수 있다.
  만료는 하루 단위(`TIMINGS.avatarUrlBucketMs`)로 내림한 날 + 2일이라 같은 날에는 같은 URL(캐시 유지)이고, 받은 뒤 24~48시간 유효하다. `expiresAt`은 이 만료와 같다. 서명에 만료가 들어가므로 오래된 URL을 계속 쓸 수 없다.

> 📝 **보정 (M3 보안 검토)**: 처음에는 버전만 서명해 버전이 바뀔 때까지 영원히 유효했다. 퇴사·이동한 사람이 예전에 받은 URL로 계속 볼 수 있어 만료를 서명에 넣었다(하루 단위 버킷으로 캐시는 유지).

> 📝 **보정 (M3 구현)**: 아바타 URL을 스토리지 서명 URL로 하면 `toUserDto`(동기 함수, 모든 응답·이벤트에서 쓴다)마다 비동기 서명이 필요하고, 서명이 바뀔 때마다 캐시가 깨진다. API가 HMAC으로 서명한 버전 경로를 주고 이미지를 직접 내려주는 쪽으로 바꿨다.

### 8.4 검색 (SRCH)
```ts
interface SearchProvider {            // packages/providers/src/search
  indexMessage(doc: MessageDoc): Promise<void>;           // postgres: 아무것도 안 함 (같은 트랜잭션에서 GIN 반영)
  removeMessage(workspaceId: string, id: string): Promise<void>;
  searchMessages(
    q: { workspaceId; access: { userId }; needles; fromUserIds?; channelIds?; before?; after?; on?; timezone;
         hasFile?; hasLink?; isThread?; recentDays? },
    page: { sort: 'relevance' | 'recent'; cursor?; limit },
  ): Promise<{ ids: string[]; nextCursor: string | null }>;   // 시간 초과 SearchTimeoutError, 위조 커서 SearchCursorError
}
```
- **MVP 구현(PostgresSearchProvider)**: `messages.content_text`에 `pg_bigm` GIN 인덱스를 건다. 인덱싱은 트랜잭션 안에서 바로 반영되므로 SRCH-06의 5초 목표를 자연히 만족한다.
- **역할 나누기**: 서버 `modules/search`가 수식어 파싱·제한 검사·이름 → ID 해석·권한 범위(`workspaceId`, `access`)를 정해 넘기고, Provider는 정렬된 메시지 ID만 돌려준다. 서버는 그 ID를 다시 같은 권한 조건으로 읽어(`hydrate`) `MessageDto`를 만든다 — 외부 엔진의 인덱스가 늦어도 볼 수 없는 메시지를 내보내지 않는다. 구현체는 `WEAVE_SEARCH_DRIVER`(`postgres`)로 고른다. 파일명·채널·사람 탭(SRCH-04)은 DB 조회라 서버가 직접 한다.
- 📝 보정(2026-12-09, 설계서 점검 C1): 처음 시그니처의 `accessibleChannelIds` 대신 `access: { userId }`를 넘긴다. 아래 권한 필터 보정(쿼리 안 조건)을 Provider 뒤에서도 유지하기 위해서다. Meilisearch 구현 때 채널 ID 목록이 필요하면 `access`에 종류를 더한다.
- **권한 필터**: 검색 쿼리 안에 "공개 채널이거나 내가 활성 멤버인 채널" 조건(`channel_id IN (SELECT … FROM channels … type='public' OR EXISTS (channel_members … left_at IS NULL))`)을 넣는다. 검색할 때마다 현재 멤버십으로 검사하므로 내보내진 사람은 바로 볼 수 없다(SRCH-06).
- **제한**: 검색어는 단어·"문구"를 합쳐 10개(`searchTermsMax`), `from:`·`in:`은 각각 10개(서버가 검사). 쿼리 하나는 Provider가 읽기 전용 트랜잭션 안에서 `SET LOCAL statement_timeout = 3000`(3초, `SEARCH_TIMEOUT_MS`)으로 끊고 더 구체적인 검색어를 안내한다. 관련도순은 offset 커서라 1,000번째까지만 넘길 수 있다(최신순은 `(created_at, id)` 커서로 제한 없음). 1글자 검색어는 최근 90일로 좁힌다(`narrowedToRecent`). LIKE 기반이라 영문 대소문자를 구분한다.
- 📝 보정(2026-12-09, M3 구현): 권한 필터를 미리 계산한 ID 배열(`ANY($ids)`) 대신 쿼리 안 조건으로 바꿨다. 채널이 많은 사용자의 배열 전달이 필요 없고 멤버십 변경과 검사 사이 틈이 없다.
- **수식어 파싱**: `packages/shared/src/search-query/`의 `parseSearchQuery`·`formatSearchQuery`(순수 함수)를 클라이언트와 서버가 함께 쓴다. 필터 UI와 수식어를 양방향으로 동기화하는 데 쓴다(SRCH-02).
  - 수식어: `from:@이름`, `in:#채널`(또는 `in:채널`), `in:@이름`(DM), `before:`·`after:`·`on:YYYY-MM-DD`, `has:file|link`, `is:thread`. 이름은 대소문자 무시, 공백이 있으면 `from:"남궁 리아"`. `"정확한 문구"`.
  - 모르는 `키:값`(URL·시각)은 일반 단어다. 잘못된 날짜·값은 조건에서 빼고 `issues`로 돌려준다(결과 화면에 안내).
  - 파서는 토큰만 뽑는다. 사람·채널 이름을 ID로 바꾸는 일은 서버가 권한 안에서 하고 결과의 `resolved`로 알려준다(못 찾으면 결과 0건).
  - 날짜 경계는 **검색하는 사람의 시간대** 기준: `before:D` = D 00:00 이전, `after:D` = D 다음 날 00:00 이후, `on:D` = D 하루.
- **정렬**: 관련도순은 `bigm_similarity`에 최신 가중치를 곱해서 계산하고, 최신순은 `created_at DESC`.
- **전환 기준**: 메시지가 1천만 건을 넘거나 p95가 1초를 넘으면 `MeilisearchProvider`로 바꾸고, Worker의 인덱싱 작업(`indexMessage`·`removeMessage` 호출)을 활성화한다. SQL은 이미 `SearchProvider`(postgres) 뒤에 있다.
- **측정(2026-12-09, M4 QA, `SearchProvider` 적용 후)**: 메시지 1,000,014건, 검색어별 30회. 전체 p50 249ms · p95 647ms · 최대 790ms. 관련도순 "배포" p95 681ms(M3 815ms), "회의록" 관련도순 658ms · 최신순 399ms, "배포 일정" 423ms, "회의록 in:#general" 96ms, 드문 단어 31ms, 결과 없음 21ms. 화면에서 Enter → 첫 결과 카드 1,049ms(Vite 개발 서버 기준). M3(p95 649ms)보다 느려지지 않았다.

### 8.5 알림 (NOTI)
```
message.created 커밋
   └─ jobs 아웃박스 "notify.message" (messageId, mentions) — 메시지와 같은 트랜잭션에 INSERT, 커밋 후 jobs:wake
Worker:
 1. 수신 후보 계산
    - DM/그룹 DM: 상대 전원
    - 채널: 멘션된 사람, @channel이면 멤버 전원, @here이면 온라인 멤버, 키워드에 걸린 사람, notify=all로 설정한 사람
    - 스레드: 팔로워 (설정에 따라)
    - 제외: 보낸 사람, 대화방 멤버가 아닌 사람(멘션은 저장만), 비활성화된 사람
    - 음소거는 뱃지·Activity를 막지 않는다(멘션은 음소거를 뚫는다, CH-08). 음소거는 푸시(3~4단계)에서만 본다
 2. mention_inbox, activity INSERT → read_state.updated(멘션 수) · activity.created 이벤트 (뱃지, Activity는 DND와 상관없이 쌓는다)
    - @here의 "온라인" = §8.6 계산 결과가 online인 멤버(자리비움 제외, 03 §17 Q4)
    - 편집(MSG-05)은 새로 추가된 멘션만 담은 작업을 다시 넣는다. DM 뱃지·스레드 답글 알림은 새 메시지일 때만
    - 리액션(MSG-07)은 "notify.reaction" 작업 → 받는 사람(메시지 작성자)의 1시간 묶음 Activity
 2.5 (M3) 푸시 대상: 대화방별 notify가 default가 아니면 그것, 아니면 워크스페이스 notifyDefault. none이거나 음소거면 제외.
     DM(새 메시지) → dm, 멘션 → mention / channel_mention, 키워드(대소문자 무시) → keyword, 팔로우 스레드 → thread_reply,
     설정이 all이면 채널 본문에 보이는 새 메시지 → message. 편집은 새 멘션만
 3. DND 확인 → DND 중이면 푸시·소리를 보내지 않는다 (NOTI-05). 끝난 뒤 몰아서 보내지 않는다
 4. 전달 경로 결정 (Redis에 있는 사용자의 클라이언트 상태를 본다)
    - 해당 대화방에 포커스가 있는 클라이언트가 있으면 → 보내지 않는다
    - 연결된 클라이언트가 있으면 → 데스크톱 > 웹 순서로(focus 프레임의 clientType, notifyPermission=granted인 연결만) 고른 1곳에만 ephemeral notification을 보낸다
    - 그런 연결이 없으면 → 구독마다 notify.push 작업 하나 (작업 트랜잭션 밖에서 보낸다, 전체 5초 제한, 임대 방식으로 최소 한 번 — 아래 보정).
      보내기 직전에 그 대화방 멤버인지 다시 확인. gone(404/410)이면 구독 삭제, 그 밖의 실패 5번이면 삭제.
      body는 항상 채운다: 미리보기를 숨겼거나 본문이 없으면 받는 사람 로케일의 일반 문구(서비스 워커는 그대로 띄운다)
    - Web Push endpoint는 허용한 푸시 서비스 호스트(WEAVE_PUSH_ALLOWED_HOSTS)·https·443만. 구독할 때 DNS가 공인 주소인지 보고,
      보낼 때는 연결 시점의 주소가 사설·루프백·링크로컬이면 연결하지 않는다(SSRF, DNS rebinding)
    - 연결 한 곳으로는 Redis user:{uid} {type:'notify', connId, payload} → 그 연결을 가진 Gateway가 ephemeral notification
 5. 이메일 지연 작업 등록 (jobs notify.email, run_at = 15분 뒤, 사용자·워크스페이스당 대기 1개, NOTI-06)
    → 실행 시점에 mention_inbox에 남은(안 읽은) 것을 최대 20건 묶어 발송. 1시간 안에 보냈으면 다음 가능 시각으로 다시 예약
    → 받는 사람이 워크스페이스 활성 멤버가 아니거나 email_notify가 꺼졌으면 보내지 않고, 그 대화방에서 나간(내보내진) 경우 그 대화방 항목은 뺀다
    → 메일 하단에 수신 거부 링크({웹}/unsubscribe/{token}, HMAC = WEAVE_EMAIL_UNSUBSCRIBE_SECRET)
```
> 📝 **보정 (M3 보안 검토)**: Worker는 종류별 레인으로 나눠 돈다 — push(동시 4), mail(2), files(2), notify(2). 한 종류가 막혀도(푸시 서비스 장애, 큰 이미지) 다른 레인은 계속 처리한다. 바깥 네트워크로 나가는 Web Push는 "외부 처리기"로, 작업 행을 먼저 꺼내 커밋한 뒤 트랜잭션 밖에서 보낸다(실패하면 다시 넣는다).
>
> 📝 **보정 (2026-12-09 안정화 QA)**: 위 방식은 행 삭제를 먼저 커밋해서, 커밋과 발송 사이에 Worker가 죽으면 그 푸시가 사라졌다("최소 한 번"이 지켜지지 않음). 이제 **임대(lease)** 방식이다: ① 짧은 트랜잭션에서 행을 잠그고 `run_at = now() + 60초`(`EXTERNAL_LEASE_SEC`), `attempts + 1`로 바꿔 커밋(다른 Worker에게 안 보임) → ② 트랜잭션 밖에서 발송 → ③ 성공하면 Redis 완료 표시 `job-sent:{id}`(1시간)를 남기고 행 삭제, 예외면 재시도 일정(지수 백오프). Worker가 ②~③ 사이에 죽으면 60초 뒤 행이 다시 보여 다른 Worker가 보낸다. 다시 가져갈 때 완료 표시가 있으면 보내지 않고 행만 지운다 → 중복은 "보낸 직후 표시를 남기기 전에 죽은" 아주 짧은 구간뿐이고, 그래도 알림 `tag`가 같아 OS 알림은 하나로 바뀐다(NOTI-04). 임대로 5번 되돌아온(처리 중 계속 죽는) 작업은 dead. 근거 `test/integration/noti04-external-lease.test.ts`.
> - 📝 보정(보안 검토 L5): `notify.push`는 `push.send`가 `ok`·`gone`을 돌려준 **바로 다음**에 완료 표시를 남긴다(그 뒤 구독 정리에서 실패·죽어도 다시 보내지 않는다). 실패 기록은 `WHERE attempts = <임대한 값>`일 때만 한다 — 임대 시간을 넘겨 다른 Worker가 다시 잡았으면 그 임대를 덮어쓰지 않는다.

> 📝 **보정 (M2, 2026-12-08)**: 작업 큐는 처음에 BullMQ로 정했으나, M2에서는 **PostgreSQL `jobs` 아웃박스**(05 §3.8)로 한다.
> 작업 행을 도메인 쓰기와 같은 트랜잭션에 넣으므로 "커밋은 됐는데 작업 등록 전에 죽는" 유실이 없고, 처리(행 잠금 → 처리 → 삭제 → 이벤트 기록)도 한 트랜잭션이라 정확히 한 번 반영된다. 새 의존성이 없고 통합 테스트에서 같은 코드로 돌릴 수 있다.
> API는 커밋 후 Redis `jobs:wake`에 넣어 Worker를 바로 깨우고(BRPOP), 놓치면 1초 폴링으로 처리한다. 처리량이 커지거나 지연 작업(이메일 15분)이 늘면 BullMQ를 다시 검토한다.

### 8.6 프레즌스 (PRES)
- Redis 키:
  - `presence:conn:{userId}` → Hash `{connectionId: json}` (TTL 90초, heartbeat 때 연장). json = `clientType, state, focusWid, focusChannelId, lastActiveAt, seenAt, closedAt?`
  - `presence:manual:{userId}` → `away` (원본은 `users.presence_manual`, `PUT /me/presence`)
- 활동: 연결할 때, `focus { state: "active" }`, `typing`을 받을 때 `lastActiveAt`을 갱신한다. 클라이언트는 입력·포커스가 있을 때 `focus active`를 **1분에 한 번 정도** 보낸다.
- 상태 계산(서버 공용 함수 `computePresence`): 살아 있는 연결(heartbeat 90초 안, 끊긴 지 30초 안)이 없으면 offline → 수동 away면 away → 어느 연결이든 10분 안에 활동이 있으면 online, 아니면 away.
- 바뀌었을 수 있으면(연결·focus·수동 변경·유예 종료) Redis `presence` 채널에 userId를 발행한다. 각 Gateway는 그 사용자를 `presence.watch` 중인 연결이 있을 때만 다시 계산해서 **바뀐 경우에만** 보낸다. 시간이 지나 바뀌는 것(10분 무활동 → away)은 heartbeat(30초)마다 다시 계산한다.
- `presence.watch`는 연결 사용자와 같은 워크스페이스에 있는 활성 멤버만 받아 준다(그 밖의 ID는 조용히 버린다).
- 끊겼다 다시 붙을 때 상태가 깜빡이지 않도록 끊긴 연결은 `closedAt`을 남기고 30초 뒤 지운다(PRES-01).
- 입력 중 표시는 저장하지 않는다. Gateway가 `typing`을 받으면(그 대화방 멤버일 때만, 연결당 10초에 20번) Redis `eph:{wid}`로 중계하고, 각 Gateway는 그 대화방 멤버 연결에만(보낸 사람 제외) `ephemeral typing`을 보낸다.

### 8.7 예약 작업 (Worker cron)
| 작업 | 주기 | 관련 ID |
|---|---|---|
| jobs 아웃박스 처리 — 레인별 동시 실행: push 4(`notify.push`), mail 2(`mail.invite`·`notify.email`), files 2(`file.process`·`avatar.process`·`workspace_icon.process`), notify 2(`notify.message`·`notify.reaction`) | 상시 (`jobs:wake` + 1초 폴링) | MSG-03, NOTI-02~06, FILE-02, WS-03 |
| 만료된 상태 메시지 지우기 → `user.updated` | 1분 | PRES-03 |
| 90일 지난 Activity 삭제 | 1시간 | NOTI-02 |
| 방해금지(수동·스케줄) 시작·끝 → `user.updated`(dndUntil). 마지막으로 알린 값은 Redis `dnd:last:{uid}` | 1분 | NOTI-05 |
| 24시간 안에 붙지 않은 업로드 지움 표시, 완료 뒤 다시 올린 업로드 키 삭제, 지운 지 24시간 지난 파일의 스토리지(원본·썸네일)와 행 삭제 | 1시간 | FILE-01, 05 |
| PUBLISH가 빠진 이벤트(`published_at IS NULL`) 다시 보내기 | 1초 | §7.4 |
| `deleted-message-purge`: 소프트 삭제한 지 30일 지난 메시지 본문 지우기(행은 묘비), 첨부 지움 표시(→ file-cleanup), 남은 `notify.push` 작업 삭제. 배치 500 × 실행당 최대 20, 이벤트 없음 (05 §3.9) | 1시간 | MSG-06, 03 §17 Q3 |
| events 파티션: 2일 앞까지 미리 만들고, 3일 지난 파티션 DROP | 1시간 | §7.4 |
| `expired-auth-cleanup`: 만료·폐기 30일 지난 이메일 초대·초대 링크, 7일 지난 세션·`auth_tokens` 삭제 (05 §3.9). WS 티켓은 Redis TTL(30초)로 사라진다 | 1시간 | WS-03, AUTH-05 |
| 30일 지난 slug 이력(`workspace_slug_history`) 지우기 | 1시간 | WS-05 |

> 📝 **보정(2026-12-09 C7)**: 본문 정리를 1일에서 **1시간**으로 바꿨다. 실행당 상한(1만 건)이 있어 밀린 것을 나눠 처리하고, 재시작이 잦아도 하루를 건너뛰지 않게 하려는 것이다. 두 작업은 Worker 여러 대 중 **하나만** 실행한다: 전용 연결의 `pg_try_advisory_lock`(잡지 못하면 건너뜀, 연결이 끊기면 DB가 풀어 준다). 종료(09 §3.2) 중이면 배치 사이에서 멈추고 지금 배치는 커밋한다. 처리 수는 `weave_retention_purged_total{kind}`와 info 로그(`job`, 건수)로 남긴다.

---

## 9. Provider 인터페이스

```ts
// packages/providers
export interface StorageProvider {
  createUploadUrl(key: string, mime: string, size: number, ttlSec: number): Promise<{ url: string; headers: Record<string, string>; expiresAt: Date }>;
  createDownloadUrl(key: string, opts: { ttlSec: number; filename?: string; inline?: boolean; contentType?: string; signedAt?: Date }): Promise<string>;
  head(key: string): Promise<{ size: number; contentType?: string } | null>;
  getRange(key: string, start: number, end: number): Promise<Buffer>;
  get(key: string): Promise<Buffer>;
  put(key: string, body: Buffer, mime: string): Promise<void>;
  delete(keys: string[]): Promise<void>;
  ensureBucket(corsOrigins: string[]): Promise<void>;   // 개발·테스트: 버킷과 브라우저 직접 업로드용 CORS
}  // 구현: S3 (@aws-sdk, path-style) — 개발 SeaweedFS. signedAt을 고정하면 같은 URL(썸네일 캐시)
export interface MailProvider   { send(msg: { to: string; subject: string; text: string }): Promise<void>; close(): Promise<void>; }  // 일반 텍스트만 (M2 구현)
export interface AuthProvider   { getAuthorizeUrl(state: string, pkce: string): string; exchangeCode(code: string, verifier: string): Promise<OidcProfile>; }
export interface PushProvider   { readonly publicKey: string; send(sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: WebPushPayload, opts?: { ttlSec?: number; urgency?: 'normal' | 'high' }): Promise<'ok' | 'gone' | 'failed'>; }  // 구현: webpush(VAPID), memory(테스트)
export interface SearchProvider { /* §8.4 */ }  // 구현: postgres(pg_bigm, API의 DB 풀을 같이 씀)
```

| 환경변수 | 개발 | 운영 (연결 예정) |
|---|---|---|
| `WEAVE_STORAGE_DRIVER`, `WEAVE_S3_ENDPOINT`·`_PUBLIC_ENDPOINT`·`_REGION`·`_BUCKET`·`_ACCESS_KEY`·`_SECRET_KEY` | `s3` (SeaweedFS, 개발 기본값 있음) | `s3` (S3 또는 사내 스토리지). 개발용 키면 기동하지 않는다 |
| `WEAVE_MAIL_DRIVER` | `smtp` (Mailpit) | `smtp` / `ses` |
| `WEAVE_AUTH_OIDC_ISSUER` | Mock OAuth2 Server | Microsoft Entra ID (`https://login.microsoftonline.com/{tenant}/v2.0`) |
| `WEAVE_SEARCH_DRIVER` | `postgres` | `postgres` → `meilisearch` |
| `WEAVE_PUSH_DRIVER`, `WEAVE_PUSH_VAPID_PUBLIC_KEY`·`_PRIVATE_KEY`·`_SUBJECT` | `webpush` + 개발용 키(`.env.example`), 테스트 `memory` | 운영 키 필수(개발용 개인 키·memory면 기동하지 않는다) |
| `WEAVE_EMAIL_UNSUBSCRIBE_SECRET` | 개발용 값 | 32자 이상 필수, 개발용 값이면 기동하지 않는다 (NOTI-06) |
| `WEAVE_PUSH_ALLOWED_HOSTS` | 비우면 브라우저 푸시 서비스 기본 목록 | 같음 (사내 푸시 게이트웨이를 쓰면 추가) |
| `WEAVE_PUBLIC_API_URL` | `http://localhost:4000/api/v1` | API 외부 주소 (아바타 URL) |
| `WEAVE_DESKTOP_UPDATE_FEED` | 비우면 업데이트 확인 안 함. 로컬 `--dir` 패키징은 `http://localhost:8090/` 자리표시 | 사내 배포 서버(https, 설치 파일 빌드 때 필수) (DESK-04) |
| `WEAVE_WEB_ORIGIN` (데스크톱 셸) | `http://localhost:5173` | 웹 앱 origin(https, 설치 파일 빌드 때 필수) (DESK-01) |
| `WEAVE_DESKTOP_START_URL`·`_AUTH_ORIGINS`·`_STORAGE_ORIGINS` | 비움 | 하위 경로 시작 주소 / SSO IdP·API origin / 파일 저장소 origin (https) |
| `WEAVE_TRUST_PROXY` | `false` | 프록시 홉 수(예: `1`) 또는 프록시 IP·CIDR 목록. `true`(모두 신뢰)는 받지 않는다 |
| `WEAVE_JWT_SECRET` | `.env.example`의 개발용 값 | 비밀 저장소 값. 운영에서 개발용 값(`change-me` 포함)이면 기동하지 않는다 |
| `WEAVE_METRICS_TOKEN` | 비움(`/metrics` 꺼짐) | 비밀 저장소 값(32자+). Prometheus에만 (09 §5) |
| `WEAVE_WORKER_PORT` · `WEAVE_OPS_HOST` | `4002` (`0`이면 끔) · `127.0.0.1` | Worker 헬스체크·메트릭 포트와 주소(운영 기본 `0.0.0.0`) (09 §3) |
| `WEAVE_SHUTDOWN_DRAIN_MS` · `WEAVE_SHUTDOWN_TIMEOUT_MS` | `0` · `25000` | `5000`(기본) · 오케스트레이터 유예보다 짧게 (09 §3.2) |
| `NODE_ENV` · `WEAVE_LOG_LEVEL` | `development` · `info` | `production` · `info` |

> 전체 환경변수 표와 운영 기동 거부 조건은 **09 §2**가 기준이다(이 표는 Provider·보안 관련 요약). `WEAVE_AUTH_OIDC_*`는 `.env.example`에만 있고 서버가 아직 읽지 않는다(Entra 연결 때, 08 R5).

---

## 10. 클라이언트 아키텍처

```
apps/web/src
├── app/            # 라우팅, 레이아웃(레일 / 사이드바 / 본문 / 우측 패널)
├── features/       # auth, workspace, sidebar, channel, message-list, composer,
│                   # thread-panel, search, activity, quick-switcher, settings, admin
├── realtime/       # WS 클라이언트, 재연결, 커서, 이벤트 → 스토어/쿼리 캐시 반영
├── stores/         # Zustand: 대화방 메타, 읽음 상태, 프레즌스, 입력 중, 전송 대기열
├── api/            # fetch 래퍼(토큰 자동 갱신), TanStack Query 훅
├── platform/       # web / desktop 분기 (알림, 뱃지, 딥링크)
└── i18n/           # ko (기본), en
```

| 데이터 | 보관 위치 | 갱신 방식 |
|---|---|---|
| 사이드바(대화방 목록, 안 읽음, 멘션) | Zustand | bootstrap → 이벤트로 갱신 |
| 메시지 목록 | Zustand (`byWs[wid].messages[cid]`, seq 오름차순) | REST 페이지(before/after/around) + 이벤트로 직접 병합 |
| 사용자 프로필 | Zustand (정규화 맵) | bootstrap + `user.updated` |
| 프레즌스, 입력 중 | Zustand (메모리만) | ephemeral 이벤트 |
| 전송 대기열 | Zustand(화면) + **IndexedDB**(`weave-outbox`, 사용자별) | 오프라인 전송 (RT-05). 보낸 순서대로 하나의 실행기가 보내고, 앞 메시지가 네트워크 오류면 멈춘다. WS `ready`·`online`에서 다시 보낸다(같은 `clientMsgId`). 새로고침 후 bootstrap 때 되살린다 |
| 레일 안 읽음 요약 (WS-02) | 불러온 워크스페이스: 사이드바 상태에서 계산 / 안 불러온 워크스페이스: Zustand `stores/rail.ts` | `GET /workspaces` 요약 → 같은 WS 연결의 이벤트로 갱신(다른 사람 루트 메시지 → 점). 이벤트만으로 계산할 수 없는 변화(`read_state.updated`, `channel.prefs_updated`, 보관, 내보내짐, `resync_required`)는 요약만 다시 받는다(500ms 디바운스). 안 불러온 워크스페이스의 커서도 보관해 재연결 때 함께 보낸다. 한계: 안 불러온 워크스페이스는 음소거 여부를 모르므로 음소거한 대화방의 새 메시지도 점을 켠다(메시지마다 요약을 다시 받지 않기 위해서. 워크스페이스를 열면 바로잡힌다) |
| 마지막 위치 (AUTH-02, WS-02) | localStorage `weave:last-location:{userId}` | `/` → 마지막 워크스페이스, `/w/:wid` → 그 워크스페이스의 마지막 대화방. 사이드바에 없으면 #general |
| slug 주소 (WS-05) | URL `/s/:slug/*` → `GET /workspaces/by-slug/{slug}` | 앱 안 주소는 ID 기준(`/w/:wid`)이라 slug가 바뀌어도 기존 링크는 깨지지 않는다. `/s/…`는 사람이 읽는 주소이고, 이전 slug도 30일 동안 같은 워크스페이스로 보낸다. 404면 "찾을 수 없음" 안내 |
| 관리 화면 (ADM-01·02, WS-05) | URL `/w/:wid/admin?tab=members\|settings` + TanStack Query(멤버 목록 무한 페이지) | 관리자·소유자만(메뉴도 숨긴다). 응답·`member.*`·`user.updated` 이벤트는 `setQueryData`로 목록에 반영한다 |
| 사이드바 표시 설정 (CH-08) | localStorage `weave:sidebar` | 섹션 접기, 정렬(알파벳순/최근 활동순). 음소거는 서버(`PATCH /channels/:cid/me`) |
| 임시 저장 | Zustand `drafts`(즉시, 사이드바 ✏️) + 서버 1초 디바운스 PUT / 비면 DELETE. bootstrap `drafts`로 복원 | `draft.updated`(다른 기기). 보내면 서버가 지우므로 로컬만 지운다. 입력창은 열릴 때의 값으로 시작한다(열려 있는 동안 다른 기기 변경은 덮어쓰지 않는다) |
| 스레드 (THR) | Zustand `threads[rootId]` (루트·답글·팔로우) | `GET …/messages/:root/replies` + `message.*`·`reaction.*`·`thread.updated`·`thread_follow.updated`·`thread_read.updated`로 직접 병합. 채널 타임라인 포함 = `threadRootId == null \|\| alsoSendToChannel` |
| 리액션 (MSG-07) | 메시지의 `reactions` | 낙관적 토글 → 응답의 `count`로 확정, 실패하면 되돌림. 이벤트의 MessageDto에는 reactions가 없으므로 기존 값을 지킨다 |
| Activity (NOTI-02) | Zustand `activity[id]` + `activityUnread` | 필터별 페이지를 받아 합치고, 화면은 필터로 걸러 최신순. `activity.created`(같은 id면 덮어씀)·`activity.read` |
| 프레즌스·입력 중 | `stores/presence.ts` (메모리) | ephemeral `presence`·`typing`. 화면에 보이는 사용자(프로필 카드, 사이드바 DM)만 `presence.watch`(300ms 묶음, 재연결 때 다시). `focus`는 바뀔 때만 + 재연결 때 |
| 사이드바 "스레드" 수 (THR-04/05) | Zustand `threadUnread` | 다른 사람의 스레드 답글(`message.created/deleted`, threadRootId), `thread_follow.updated`가 오면 `GET /threads?limit=1`로 **수만** 다시 받는다(500ms 묶음). 팔로우 중인 스레드 전체 목록이 클라이언트에 없어 이벤트만으로 셀 수 없기 때문. `thread_read.updated`는 그 값을 그대로 쓴다 |
| 임시 저장 다시 저장 막기 (MSG-10) | | 저장된 임시 저장을 되살려 입력창을 열기만 해도 작성기가 변경을 알린다 → 내용이 같으면 PUT하지 않는다(다른 기기에서 보내 지운 임시 저장을 되살리지 않게) |
| 실시간 연결 상한 (4008) | `useSocketStatus` `displaced` | 사용자당 동시 연결 상한을 넘어 서버가 끊으면(4008) **자동으로 다시 붙지 않는다**(탭끼리 서로 끊는 루프 방지). 배너 + [다시 연결] |
| 이모지 | 렌더링용 맵(빌드 생성, `virtual:emoji-chars`) / 선택기용 데이터(지연 로딩) | 06 §5.2 |
| 빠른 전환기 최근 방문 | localStorage `weave:recent-visits:{uid}:{wid}` | 기기별 (backend 결정 6) |
| 업로드 (FILE-01) | Zustand `stores/uploads.ts` (작성기 키 = 임시 저장 키) | 상태 머신 `queued → preparing → uploading(진행률, XHR PUT) → completing → done \| error \| canceled`(끝난 상태는 늦은 응답으로 바뀌지 않는다). 대화방을 옮겨도 계속된다. 보낼 때는 `done`인 파일만 `fileIds`로 대기열(IndexedDB)에 넣는다 — 업로드 중에는 전송 버튼을 끈다. 취소하면 붙지 않은 파일을 `DELETE`한다 |
| 서명 URL (FILE-02/03) | 메모리 캐시 `lib/fileUrls.ts` (`fileId:variant:보기/다운로드`) | 같은 마이크로태스크의 요청을 `POST /files/urls` 한 번(최대 100개)으로 묶는다. `expiresAt` 30초 전까지 같은 URL을 다시 쓴다(브라우저 이미지 캐시가 맞는다). 화면에 남아 있으면 만료 전에 다시 받는다 |
| 알림 권한·푸시 (NOTI-04) | `features/notifications` | 첫 진입에 묻지 않고 사이드바 배너 [알림 켜기]에서만 묻는다. `focus` 프레임에 `clientType`·`notifyPermission`을 싣고, 권한이 바뀌면(창이 다시 보일 때 확인) 다시 보낸다. ephemeral `notification` → Notification API(지금 보는 대화방이면 띄우지 않음, 클릭 → `?m=`/`?thread=`). 권한이 granted면 서비스 워커 `{BASE_PATH}/sw.js`(범위 `{BASE_PATH}/`)로 Web Push를 구독하고, 로그아웃 때 해지한다. 서비스 워커는 `registration.scope`로 주소를 만들고 열린 창에 `postMessage`로 이동을 맡긴다 |
| 방해금지 (NOTI-05) | `MeDto.dndUntil`(세션) + 사용자 맵의 `dndUntil` | 프리셋 끝 시각은 클라이언트가 내 시간대로 계산(`lib/notify.ts`, "내일까지" = 내일 오전 9시). 응답 `activeUntil`을 바로 반영, 다른 사람은 `user.updated`. 끝나는 순간 다시 그린다 |
| 검색 (SRCH) | URL `/w/:wid/search?q=&tab=&sort=` + TanStack Query(무한 페이지) | 상태는 검색어 문자열 하나다. 필터 UI는 `parseSearchQuery`로 읽고 `formatSearchQuery`로 다시 쓴다(양방향). 최근 검색어는 `GET /search/recent`(지울 때 캐시에서 바로 뺀다) |
| 포커스 관리 (MSG-01, UX-06) | `lib/restoreFocus.ts` `useRestoreFocus`, `lib/focusGuard.ts` `focusInOtherField` | 대화방·스레드를 열면 작성기에 포커스를 주되, 포커스가 이미 다른 입력란(검색창 등)이나 대화상자 안에 있으면 빼앗지 않는다(`focusInOtherField`). 앱 셸 대화상자는 닫히면서 언마운트되므로, 닫은 뒤 포커스가 `<body>`에 있을 때만 열기 전 요소로 되돌린다(`useRestoreFocus`, WCAG 2.4.3). M4 QA에서 추가(`tests/e2e/specs/m4-focus.spec.ts`) |
| 화면 언어 (UX-07) | 서버 `MeDto.locale`(진실) + localStorage 캐시 | 우선순위는 **서버 값 > 브라우저 언어**. 서버 값이 null이면 브라우저 언어(`navigator.languages`), localStorage는 서버 응답 전 첫 화면만 그 언어로 그리는 캐시다. 설정 화면은 `PATCH /me { locale }`, 다른 기기는 `me.updated`(§7.5 7번). 바뀌면 다시 불러온다. 데스크톱이면 해석한 언어를 `setLanguage`로 셸에 알린다(§3.2). 서비스 워커는 등록 주소 `sw.js?lang=`로 일반 알림 문구 언어를 안다 |
| 좁은 화면 (UX-04) | `packages/ui` `useMediaQuery(NARROW_QUERY)` + `useModalLayer` | 768px 미만에서 레일+사이드바 드로어, 스레드 전체 화면 시트. 오버레이는 `useModalLayer`(뒤 화면 `inert`, 포커스 가두기, 닫으면 연 요소로 포커스 복귀), 앱 높이는 `h-app`(`dvh` + `visualViewport`) (06 §4.2) |
| 데스크톱 연동 (DESK) | `platform/`(브리지 감지), `features/shell/DesktopIntegration.tsx`·`DesktopLinkOffer.tsx` | `window.weaveDesktop`이 있으면 알림·뱃지·방해금지 상태를 브리지로 보내고, 셸 명령(검색 포커스, 설정 열기, 딥링크, 업데이트 준비)을 받는다. 웹에서 메시지 링크로 처음 들어오면 "데스크톱 앱에서 열기"를 제안한다(06 §5.1 Banner) |

> 📝 **보정 (2026-12-08, M1 구현)**: 메시지 목록은 TanStack Query 대신 **Zustand 스토어**에 둔다. 실시간 이벤트·낙관적 항목·페이지 병합을 한 곳(`stores/workspace.ts`의 `reduceEvent`)에서 멱등하게 처리하기 위해서다. TanStack Query는 워크스페이스 목록, bootstrap, 채널 브라우저처럼 이벤트로 바뀌지 않는 조회에만 쓴다. 가상 스크롤(MSG-09)과 IndexedDB 대기열(RT-05)은 M1 잔여 작업에서 구현했다(아래 보정).
> 📝 **보정 (2026-12-08, MSG-09 처음 위치)**: 처음 위치(새 메시지 구분선 가운데·링크 메시지 가운데·맨 아래)는 행 높이를 재는 동안 바뀌므로, 매 프레임 측정값으로 목표 offset을 다시 계산해 3프레임 연속 그대로일 때 확정한다. 확정 전에는 스크롤로 과거·최신을 불러오지 않고 자동 읽음 처리도 하지 않는다. WebSocket 연결 시도에는 세대 번호를 두어 `stop()`→`start()` 사이의 오래된 시도가 소켓을 만들지 않는다(StrictMode 이중 effect에서 연결 2개가 남던 문제).
> 📝 **보정 (2026-12-08, MSG-09 가상 스크롤)**: TanStack Virtual로 메시지 행만 가상화한다(가변 높이, 실측). 과거 메시지가 위에 붙으면 화면 맨 위에 걸친 **메시지 행**(날짜 구분선·맨 위 안내 행 제외)을 기준으로 scrollTop을 옮겨 보던 자리를 유지한다. 행이 절대 위치라 날짜 구분선의 sticky가 동작하지 않으므로, 화면 맨 위 행의 날짜를 목록 위에 띄운다. 스크롤할 때마다 행이 DOM에 들어오므로 목록(`role="log"`)의 `aria-live`는 끄고, 새로 온 다른 사람 메시지는 목록 밖의 별도 알림 영역이 "이름: 내용"으로 읽는다. 측정(운영 빌드, 헤드리스 Chromium, 메시지 1만 건): 120px씩 스크롤 60fps(p95 20ms), DOM의 행 약 30개.
> 📝 **보정 (2026-12-08, NOTI-01)**: `read_state.updated`는 권위 있는 값이라 클라이언트는 max가 아니라 그 값으로 덮어쓴다("여기부터 안 읽음으로 표시"는 뒤로 옮긴다). 로컬 낙관적 처리와 `/read` 응답만 앞으로 이동(max)이다.
> 📝 **보정 (2026-12-08, 번들)**: 메시지 화면, 작성기(Tiptap·ProseMirror), 구문 강조(lowlight), 대화상자, 로그인 화면은 동적 import로 나눈다. 초기 청크에 남는 큰 것은 react-dom, react-router, zod(`@weave/shared` 배럴이 스키마를 모두 평가)다.
> 📝 **보정 (2026-12-09, M3 디자인 검토)**: 드롭 영역은 작성기가 아니라 대화방 화면·스레드 패널 전체다(놓은 파일은 그 영역 작성기의 업로드로). 영역 밖에 놓은 파일은 브라우저가 열지 않게 막는다. 업로드 안내는 작성기마다 늘 있는 낭독 영역(거절 alert, 완료·실패 polite)으로 하고 진행률은 읽지 않는다. 개발용 하위 경로 실행에서는 웹이 서버가 준 스토리지·아바타 URL의 원점을 `{BASE_PATH}/s3`·`{BASE_PATH}/api/v1`로 바꾸고(`viaBasePath`, 루트 실행에서는 그대로), 프록시가 `/s3` 접두어를 뗀 뒤 내부 주소 기준으로 서명·만료를 검증하고 그대로 넘긴다. 서버 공개 주소(`.env`)는 바꾸지 않는다.
> 📝 **보정 (2026-12-09, M3 웹)**: 검색창 단축키는 데스크톱 `Ctrl/Cmd+F`, 웹은 브라우저 찾기와 겹치지 않게 `Ctrl/Cmd+Shift+F`. 이메일 수신 거부 페이지(`/unsubscribe/:token`)는 로그인 없이 열리고, 메일 보안 검사기가 링크를 미리 열어도 꺼지지 않도록 버튼을 눌러야 `POST`한다. 라이트박스·PDF/동영상 미리보기·검색 화면·알림 설정은 지연 로딩한다.
> 📝 **보정**: 기록된 이벤트는 개인 이벤트까지 모두 `ws:{wid}`로 발행한다. 워크스페이스 seq가 한 채널에서 연속이어야 Gateway가 구멍을 검사할 수 있기 때문이다 (§7.4).

---

## 11. 배포 / 운영

### 11.1 개발 환경 (`infra/docker-compose.yml`)
| 서비스 | 이미지 (고정 태그) | 호스트 포트 (기본값) |
|---|---|---|
| postgres | 직접 빌드 (`postgres:17.12-bookworm` + pg_bigm `v1.2-20261118`) | 5432 |
| redis | `redis:7.4.7-alpine` | 6379 |
| storage | `chrislusf/seaweedfs:4.57` (S3 API / Filer UI) | 8333 / 8888 |
| mailpit | `axllent/mailpit:v1.34.1` | 1025 / 8025 |
| mock-oauth | `ghcr.io/navikt/mock-oauth2-server:8.0.0` | 9080 |

> 📝 **보정**: MinIO는 공식 커뮤니티 Docker 이미지 배포가 중단되어(2026-12-08 확인) 개발용 S3 대체재를 SeaweedFS로 바꿨다. mock-oauth는 개발 서버의 8080 포트가 이미 쓰이고 있어 9080으로 옮겼다. 호스트 포트는 모두 `.env`의 `WEAVE_*_PORT`로 바꿀 수 있다.

`pnpm dev`를 실행하면 Turborepo가 web(Vite, 5173), server(api 4000, gateway 4001, worker)를 동시에 띄운다. desktop은 M4에 추가한다.

### 11.2 운영 환경 (가정)
- 컨테이너 이미지 1개에 역할 3개(API, Gateway, Worker)를 담는다. 오케스트레이터는 사내 환경이 정해지면 결정한다(02 §8).
- PostgreSQL은 Primary 1대와 읽기 복제본 1대로 구성한다(검색, 히스토리 읽기 부하 분산은 Phase 2). 매일 백업하고 PITR을 켠다.
- Redis는 단일 노드와 복제본으로 구성한다. 큐 데이터를 보존하기 위해 AOF를 켠다.
- 리버스 프록시는 WebSocket 업그레이드를 지원해야 하고, idle timeout을 120초 이상으로 잡는다.
- 배포 구성·헬스체크·graceful shutdown·백업과 복구·장애 대응·베타 전 체크리스트는 **09-operations**에 있다. 마이그레이션은 전진 전용이다(롤백 스크립트 없음, 09 §6.4).

### 11.3 관측성
| 항목 | 도구 | 주요 지표 |
|---|---|---|
| 로그 | pino (JSON) → 사내 로그 시스템 | `requestId`, `userId`, `workspaceId` 포함(요청 문맥, 09 §4.1), 비밀 값 가림(09 §4.2). 관리 조치는 `audit_logs`(09 §4.4) |
| 메트릭 | Prometheus (`/metrics`, 토큰) | API p95, WS 연결 수, 이벤트 발행 지연(커밋→PUBLISH), 큐 적체·실패, 발행 누락 재전송 건수 (09 §5). **전달 지연**(커밋→수신)은 부하 테스트·클라이언트 측정 |
| 트레이싱 | OpenTelemetry | API → DB → Redis → Gateway 구간 |
| 에러 | Sentry (가정) | web, desktop, server |
| 클라이언트 | 자체 이벤트 | 메시지 전송→확정 시간, 재연결 횟수, resync 횟수 |

---

## 12. 성능 목표 대응 (02 §4)

| 목표 | 설계상 대응 |
|---|---|
| 메시지 전달 p95 ≤ 300ms | REST 처리(~50ms) → 커밋 → Redis PUBLISH → Gateway 필터 → 전송. DB 왕복을 최소화하고, 알림 계산은 Worker로 넘긴다. 측정(11주차 k6, 같은 4코어 머신이라 참고용): 2,000 연결·초당 50건 p50 27 · p95 **106** · p99 427ms, 연결 500→1,000→2,000 p95 56→90→132ms. CPU 경합 때 p95 5.5초(병목: `workspace_event_counters` 행 잠금, 09 §7.6). 결과 전체는 02 §4.1 |
| 채널 진입 p95 ≤ 500ms | `(channel_id, seq)` 인덱스, 50개 페이지, bootstrap 캐시, 이미 방문한 채널은 Query 캐시로 즉시 표시 |
| 검색 p95 ≤ 1s (100만 건) | pg_bigm GIN 인덱스 + `workspace_id`, 채널 조건 + LIMIT, 3초 statement_timeout. 측정(M4 QA, 메시지 1,000,014건, 검색어별 30회): 전체 p50 249ms · p95 **647ms** · 최대 790ms, 관련도순 "배포" p95 681ms(M3 815ms). `SearchProvider`로 옮긴 뒤에도 느려지지 않았다. 넘으면 Meilisearch로 전환 |
| 동시 접속 2,000명 | Gateway 2대(각 1만 연결 이상 처리 가능), 상태 없는 API 2대 이상. 측정: Gateway 1대에 2,000 연결, RSS 약 165MB(연결당 약 15~25KB, §7.7 예산 50KB 안), CPU 평균 18% |
| 재연결 시 유실 없음 | events 로그 + 커서 + Gateway의 구멍 감지·보충 + `/sync` + resync 폴백. 카오스 점검(Gateway·Worker·API 강제 종료, Redis 정지, 1만 건 초과, 여러 기기)에서 유실·중복·순서 위반 0 (`rt-chaos.test.ts`, `tests/load/chaos/`) |

---

## 13. 테스트 전략

| 레벨 | 도구 | 범위 |
|---|---|---|
| 단위 | Vitest | 권한 정책, 검색 수식어 파서, 메시지 렌더러(XSS 케이스), 알림 대상 계산 |
| 통합 | Vitest + Testcontainers (PG, Redis, SeaweedFS) | API 엔드포인트, 트랜잭션, `channel_seq` 동시성, 이벤트 발행 |
| **권한** | 정책 테이블에서 자동 생성 | 03 §12의 모든 조합 × REST/WS/검색/파일 경로 (ADM-03). 조합: `common/permission/policy.test.ts`(§12 모든 행 × 역할·관계), 관리 행 HTTP: `test/integration/adm.test.ts`. 경로: `domain.test.ts`·`m2`·`m3`(파일·검색)·`m3-security`(알림)·`m4-qa`(`/sync`)·`test/realtime/gateway.test.ts`. 모든 경로 열거: `test/integration/adm03-all-routes.test.ts`(등록된 REST 경로 전부를 분류표와 대조, 분류하지 않은 새 경로는 실패), 이벤트 audience: `test/realtime/adm03-event-audience.test.ts`(`EVENT_TYPES` 전부, 현재 27종). **새 엔드포인트·이벤트를 추가하면 두 테스트의 분류표에 넣어야 한다** |
| 보안 헤더 | Playwright | 5180(serve-proxied)의 CSP·nosniff·HSTS(https일 때만), 브라우저 CSP 위반 0건, 쿠키 속성·CSRF(`tests/e2e/specs/adm-04-security.spec.ts`). 운영 HTTPS(Secure 쿠키, WSS, API HSTS)는 운영 연결 때 (08 §4) |
| 접근성·반응형·언어 (UX) | Playwright + axe-core | `ux-a11y.spec.ts`(주요 화면 WCAG 2.1 A·AA, 라이트·다크·360px·영어), `ux-04-responsive.spec.ts`(360·767·1280px), `ux-07-language.spec.ts`. 번역 키 일치는 단위 `apps/web/src/i18n/locales.test.ts`. 실제 모바일 기기·스크린리더 청취·200% 확대는 사람 확인(08 §4.2) |
| 실시간 | 다중 클라이언트 시나리오 | 끊김·재연결, 이벤트 순서 뒤바뀜, Gateway 구멍 보충(PUBLISH 누락 주입), 같은 clientMsgId로 재전송. `test/realtime/*`(정렬기 시작 `rt02-sequencer-start`, 큰 구멍 `rt02-gap-too-large`, 커서 앞섬 `rt03-cursor-ahead`), 카오스 `test/integration/rt-chaos.test.ts`(11개), 외부 작업 임대 `noti04-external-lease.test.ts` |
| 운영 | Vitest 통합 | 헬스·종료(1012, drain)·로그 가림·메트릭 토큰·감사 로그 `test/integration/ops.test.ts`, 운영 기동 거부 `src/config.test.ts` (09) |
| E2E | Playwright (브라우저 2개 동시) | 핵심 흐름: 가입 → 워크스페이스 → 채널 → 메시지 → 스레드 → 검색 → 알림 |
| IME | Playwright + 조합 입력 이벤트 | 한글 조합 중 Enter (MSG-01) |
| 부하 | k6 (WebSocket) | `tests/load/ws-fanout.js`(2,000 연결, 초당 50 메시지, 전달 지연·유실·중복·순서), `ws-ramp.js`(500→2,000), `chaos/run-case.sh`(프로세스 강제 종료). 개발 서버와 분리된 부하 인스턴스(`instance.sh`)에서 돌린다. 절차·결과는 `tests/load/README.md` |
| 데스크톱 | Vitest + Playwright Electron | 단위(이동·권한·뱃지·메뉴·업데이트 주기·배포 검사), E2E 가짜 웹(`apps/desktop/e2e/desktop.spec.ts`)과 실제 개발 웹(`real-web.spec.ts`): 알림 브리지, 딥링크, 트레이, 단축키. 설치 파일·서명·실제 자동 업데이트·OS 뱃지 표시는 Windows/macOS 실기기 QA |

---

## 14. 아키텍처 결정 기록 (ADR 요약)

| # | 결정 | 버린 대안 | 이유 |
|---|---|---|---|
| ADR-01 | 쓰기 REST + 읽기 WS | 모든 동작을 WS로 처리 | 재시도, 멱등성, 권한, 관측을 한 경로로 모음 |
| ADR-02 | 워크스페이스별 이벤트 seq(카운터 테이블) + 커서. 구멍 감지는 Gateway가 담당 | 사용자별 이벤트 스트림 / 전역 시퀀스 | 쓰기량이 멤버 수만큼 늘어나지 않음. 전역 시퀀스는 워크스페이스별로 보면 구멍이 생겨서 유실 감지에 쓸 수 없음 |
| ADR-03 | 대화방별 `channel_seq` | 타임스탬프 정렬 | 엄격한 순서, O(1) 안 읽음 판단 |
| ADR-04 | PostgreSQL + pg_bigm으로 검색 시작 | 처음부터 OpenSearch | 운영할 컴포넌트가 줄고, 인덱스가 즉시 반영됨. Provider로 교체 가능 |
| ADR-05 | Electron이 호스팅된 웹 앱을 로드 | 웹 빌드를 앱에 번들 | 웹 배포가 곧 데스크톱 배포. 쿠키, 인증 흐름이 웹과 같음 |
| ADR-06 | 단일 서버 코드베이스 + 역할 3개 | 기능별 마이크로서비스 | 팀 규모와 12주 일정에 맞춤. 역할별로 따로 확장 가능 |
| ADR-07 | `ws` 직접 사용 | Socket.IO | 프로토콜(커서, 재전송)을 직접 제어. 클라이언트가 가벼움 |
| ADR-08 | WebSocket 접속에 일회용 티켓 | URL에 JWT 넣기 / 쿠키 | 로그에 토큰이 남지 않음. Origin 검사와 함께 사용 |

---

## 15. 남은 결정 / 리스크

| # | 항목 | 현재 가정 | 확인 시점 |
|---|---|---|---|
| R1 | 운영 인프라 (클라우드 / 온프레미스, 오케스트레이터) | 컨테이너 기반 | 실제 연결 시점 |
| R2 | pg_bigm을 쓸 수 있는지 (관리형 DB인 경우) | 쓸 수 있음. 못 쓰면 pg_trgm + Meilisearch를 앞당김 | 2주차 |
| R3 | 사내 IdP 종류 | ✅ **Microsoft Entra ID**로 결정(2026-12-08). 연결 전까지 더미 계정 로그인. OIDC 표준만 사용 | 연결 시점 |
| R4 | 데스크톱 코드 서명 인증서(Windows Authenticode, Apple 개발자·공증 계정)와 업데이트 피드 서버 | 미확보. 서명 없는 빌드는 자동 업데이트를 받지 못한다(`electron-builder.yml` `verifyUpdateCodeSignature`). `publisherName`은 실제 인증서 CN과 맞춰야 한다 | 사내 베타 전 (00 열린 질문) |
| R5 | Web Push를 사내망에서 쓸 수 있는지 (외부 푸시 서비스 접근) | 쓸 수 있음. 막히면 데스크톱 알림에 의존 | 6주차 |
| R6 | 대형 채널(500명 이상) `@channel` 알림 폭주 | Worker 배치 처리. 11주차 k6는 50명 채널로 쟀고 500명 `#general` 시나리오(`TARGET=general`)는 결과가 없다 | 분리된 부하 발생기로 다시 잴 때 (08 T12) |

---

## 16. 다음 단계
- M1~M4 완료(진행 표는 00). M4에서 데스크톱 셸(§3.2)과 `focus.clientType=desktop` 알림 우선순위(§8.5 4단계)를 Linux VM의 실제 Electron 앱으로 확인했다. 설치 파일·서명·자동 업데이트는 Windows/macOS 실기기 QA가 남았다(R4).
- ADM(WS-05·06, ADM-01~04) 완료(2026-12-09): 관리 API(§6.2), `member.*`·`workspace.updated` 이벤트(§7.3), 끊긴 사이 빠진 워크스페이스 처리(§7.5 6번), 비활성화는 워크스페이스 단위 차단(§8.1), 웹 보안 헤더(§6.1). WS-04 도메인 자동 가입(`/workspaces/discover`)은 남았다.
- UX 단계(11주차 전반) 완료(2026-12-09): 좁은 화면 오버레이(§10, 06 §4.2), 화면 언어 계정 저장·`me.updated`(§6.2·§7.3·§7.5 7번), 셸 `setLanguage`(§3.2), 모든 경로 권한 테스트(§13).
- 11주차 안정화 완료(2026-12-09): k6 부하(§12, 02 §4.1), 카오스 점검과 그 과정에서 고친 보충 규칙(§7.4), 커서 앞섬 resync(§7.5 4), 1012 재접속(§7.7), 외부 작업 임대(§8.5), 운영 경로(§6.2 OPS), 운영 문서 09. 권한 캐시는 두지 않기로 했다(§8.2).
- 다음은 사내 베타 준비: 운영 환경이 정해지면 09 §9 체크리스트(B1~B14), 분리된 부하 발생기로 재측정(08 T12), 운영 HTTPS 확인, 데스크톱 실기기 QA, Entra 연결(08).
