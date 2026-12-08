# 시스템 아키텍처 및 API 설계 (MVP)

> 기준 문서: [02-mvp-scope.md](./02-mvp-scope.md), [03-requirements.md](./03-requirements.md)
> 작성일: 2026-12-08 · 상태: **초안 (v0.1)**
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
- 보안: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. 허용 origin이 아닌 페이지로 이동하면 막고 외부 브라우저로 연다.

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
| Rate limit | `429` + `Retry-After` 헤더. 사용자별: 메시지 전송·편집 초당 5건, 채널 생성 분당 20, DM 열기·멤버 추가 분당 30, 워크스페이스 생성 시간당 5, `PATCH /me` 분당 20, WS 티켓 분당 30. IP별: 로그인 분당 30. 클라이언트 IP는 `WEAVE_TRUST_PROXY`로 지정한 프록시의 `X-Forwarded-For`만 믿는다(기본: 믿지 않음) |
| 이벤트 커서 | 변경 API의 응답 헤더 `X-Event-Seq`. 클라이언트가 자기 변경을 중복 적용하지 않게 한다 |

### 6.2 엔드포인트 목록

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
| GET · PATCH | `/me` | 내 프로필 | AUTH-06 |
| POST | `/me/avatar` | 아바타 업로드 URL 발급 | AUTH-06 |
| GET · PATCH | `/me/preferences` | 테마, 알림, 단축키 등 개인 설정 | NOTI-03 |
| POST | `/realtime/ticket` | WebSocket 접속용 일회성 티켓 발급 | RT-01 |

**워크스페이스 (WS / ADM)**
| Method | Path | 설명 | ID |
|---|---|---|---|
| GET · POST | `/workspaces` | 내 워크스페이스 목록(안 읽음 요약 `hasUnread`, `mentionCount` 포함) / 생성. 둘 다 사이드바에 보이는 대화방(활성 멤버십·숨기지 않음·보관 안 됨)만 센다. `hasUnread`는 음소거 대화방을 빼고, `mentionCount`는 음소거 대화방도 센다(멘션은 음소거를 뚫는다) | WS-01, 02 |
| GET · PATCH | `/workspaces/{wid}` | 조회 / 설정 변경 | WS-05 |
| GET | `/workspaces/{wid}/bootstrap` | 첫 화면 데이터(§6.3) | WS-02 |
| GET | `/workspaces/{wid}/members` | 멤버 목록·검색 | ADM-01 |
| PATCH | `/workspaces/{wid}/members/{uid}` | 역할 변경, 비활성화, 재활성화 | ADM-01, 02 |
| POST | `/workspaces/{wid}/leave` | 나가기 | WS-06 |
| POST | `/workspaces/{wid}/transfer-ownership` | 소유권 이전 | ADM-01 |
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
| POST | `/channels/{cid}/messages` | 전송 `{ clientMsgId, contentJson, threadRootId?, alsoSendToChannel? }` (`fileIds[]`는 M3). 답글에 답글은 400 `THREAD_NESTING_NOT_ALLOWED`, `alsoSendToChannel`은 `threadRootId`가 있을 때만. 보낸 대화방·스레드의 임시 저장은 지운다 | MSG-01, THR-01, 03 |
| PATCH | `/messages/{mid}` | 편집 | MSG-05 |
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

**파일 (FILE)**
| Method | Path | 설명 | ID |
|---|---|---|---|
| POST | `/files` | 업로드 준비 `{ name, size, mime }` → `{ fileId, uploadUrl }` | FILE-01 |
| POST | `/files/{fid}/complete` | 업로드 완료 알림 → 후처리 작업 등록 | FILE-01 |
| DELETE | `/files/{fid}` | 첨부 삭제 | FILE-05 |
| GET | `/files/{fid}/download` | 권한 검사 후 서명 URL로 302 리다이렉트 (5분 유효) | FILE-03 |
| GET | `/files/{fid}/thumb/{size}` | 썸네일 (같은 방식) | FILE-02 |
| GET | `/channels/{cid}/files?cursor=` | 대화방 파일 목록 | FILE-04 |

**검색 / Activity / 상태**: `/quick-switch`, `/activity`는 앞에 `/workspaces/{wid}`가 붙는다. `/me/*`는 사용자 단위라 붙지 않는다.
| Method | Path | 설명 | ID |
|---|---|---|---|
| GET | `/search/messages?q=&sort=&cursor=` | 메시지 검색. 수식어는 서버에서 파싱 | SRCH-01, 02 |
| GET | `/search/files` · `/search/channels` · `/search/people` | 탭별 검색 | SRCH-04 |
| GET | `/quick-switch?q=&limit=` | 빠른 전환기 서버 보강 결과 → `{ items: (channel \| user)[] }`. "최근 방문"은 클라이언트 로컬 | SRCH-03 |
| GET | `/activity?filter=all\|mentions\|reactions\|threads&cursor=&limit=` | Activity 목록 → `{ items: ActivityDto[], nextCursor, unreadCount }` | NOTI-02 |
| POST | `/activity/read` | `{ ids: [] }` 또는 `{ all: true }` → `{ ids \| null, unreadCount }` + `activity.read` | NOTI-02 |
| PUT · DELETE | `/me/status` | 상태 메시지 `{ emoji(단축 이름) \| null, text ≤100, expiresAt \| null }` → `MeDto` + `user.updated`. 만료 프리셋은 클라이언트가 사용자 시간대로 `expiresAt`을 계산 | PRES-03 |
| PUT · DELETE | `/me/dnd` | 방해금지 설정 / 해제 | NOTI-05 |
| PUT | `/me/presence` | `{ manual: "away" \| "auto" }` → `PresenceDto` | PRES-01 |
| GET | `/sync?cursors=` | 델타 동기화 (§7.5) | RT-03 |

### 6.3 Bootstrap 응답
워크스페이스에 처음 들어올 때 **요청 한 번**으로 사이드바를 그릴 수 있도록 한다.
```jsonc
GET /api/v1/workspaces/{wid}/bootstrap
{
  "workspace": { "id": "...", "name": "...", "slug": "...", "iconUrl": "...", "settings": {...} },
  "me": { "userId": "...", "role": "admin", "manualAway": false },   // preferences·dnd는 M3
  "channels": [
    { "id": "...", "type": "public", "name": "general", "lastSeq": 1042,
      "lastReadSeq": 1040, "mentionCount": 1, "muted": false, "notify": "mentions",
      "dmUserIds": null }
  ],
  "users": [ /* 사이드바·DM에 필요한 최소 프로필 + 상태 메시지(statusEmoji/Text/ExpiresAt) */ ],
  "threads": { "unreadCount": 3 },
  "activity": { "unreadCount": 2 },
  "drafts": [ { "channelId": "...", "threadRootId": null, "contentJson": {...}, "updatedAt": "..." } ],  // ✏️ 표시는 이 목록으로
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
{ "t": "error", "code": "RATE_LIMITED", "message": "…", "frame": "typing" }   // frame이 없으면 subscribe에 대한 오류
{ "t": "ping" }

// 클라이언트 → 서버
{ "t": "pong" }
{ "t": "subscribe", "cursors": { "<wid>": 88123 } }
{ "t": "typing", "wid": "…", "channelId": "…", "threadRootId": null }   // 입력하는 동안 3초 간격
{ "t": "presence.watch", "userIds": ["…"] }        // 화면에 보이는 사용자만 구독, 보낼 때마다 전체 교체 (최대 500명)
{ "t": "focus", "state": "active" | "idle" | "hidden", "wid": "…", "channelId": "…" }  // away 판단, 알림 억제
```
- 계약: `ClientFrame`(`packages/shared/events/protocol.ts`), 서버 프레임 `ServerFrame`, ephemeral 페이로드 `EPHEMERAL_PAYLOADS`.
- `typing`: Gateway가 같은 워크스페이스의 그 대화방 멤버 연결에만 중계한다(보낸 사람 자신은 제외). 받은 쪽은 5초 동안 새 신호가 없으면 지운다(PRES-02).
- `presence.watch`: 보낼 때마다 목록 전체를 바꾼다. 새로 들어온 사용자는 현재 상태를 `presence` ephemeral로 바로 한 번 받는다(사이드바 DM 점, 프로필 카드, 멤버 목록).
- 한도: `typing`은 같은 (사용자, 대화방, 스레드)를 2.5초에 1건으로 합치고(조용히 버림), 사용자 전체로 10초에 20번. `presence.watch`는 사용자 전체로 10초에 10번. 넘으면 `error { code: 'RATE_LIMITED', frame }`.
- 사용자당 동시 연결은 10개까지. 넘으면 **가장 오래된 연결을 4008로 끊는다**(새 탭·재접속을 거절하면 사용자가 복구할 수 없으므로). 다른 게이트웨이의 연결은 `user:{uid}`의 `conn.evict` 신호로 끊는다. 클라이언트는 4008이면 자동 재접속하지 않는다.
- `error.frame`: 어느 프레임에 대한 오류인지. 클라이언트는 `subscribe`(또는 `frame` 없음)의 `RATE_LIMITED`에만 다시 구독한다.

> 📝 **보정 (M2 계약)**: 처음 예시에는 `typing`·`focus`·`ephemeral`에 `wid`가 없었다. 연결 하나로 여러 워크스페이스를 받으므로(RT-01) 워크스페이스를 명시하도록 바꿨다. 프레즌스는 사용자 단위라 `wid: null`이다.
- `event`: DB에 기록되는 이벤트. `seq`가 있고 다시 받을 수 있다.
- `ephemeral`: 입력 중 표시, 프레즌스. 기록하지 않고 다시 받을 수도 없다.

### 7.3 이벤트 카탈로그
| type | 전달 대상 | 데이터 요약 | 관련 ID |
|---|---|---|---|
| `message.created` | 대화방 멤버 (공개 채널이면 미리보기 중인 사람도) | 메시지 전체, `clientMsgId` | MSG-01 |
| `message.updated` | 대화방 멤버 | `message` (MessageDto 전체. `reactions`는 없다 → 기존 값 유지) | MSG-05 |
| `message.deleted` | 대화방 멤버 | `message, hard` (`hard=false`면 답글이 있어 placeholder로 남는다) | MSG-06 |
| `reaction.added` / `reaction.removed` | 대화방 멤버 | `messageId, channelId, threadRootId, emoji, userId, count`(이 이모지의 권위 있는 총 개수) | MSG-07 |
| `thread.updated` | 대화방 멤버 | `rootId, channelId, replyCount, replyParticipantIds(≤5), lastReplyAt, lastReplySeq` | THR-02 |
| `channel.created` / `channel.updated` / `channel.archived` | 공개 채널이면 워크스페이스 전체, 비공개면 멤버 | 채널 메타 | CH-01, 02, 05 |
| `channel.member_joined` / `channel.member_left` | 대화방 멤버 + 해당 사용자 | `channel, userIds` | CH-04 |
| `read_state.updated` | **본인의 다른 기기** | `channelId, lastReadSeq, mentionCount` (권위 있는 값. "안 읽음으로 표시"로 뒤로 갈 수 있다). M2: Worker가 멘션을 `mention_inbox`에 넣거나 스레드 읽음으로 지울 때도 이 이벤트로 멘션 수를 알린다 | NOTI-01, MSG-03 |
| `channel.prefs_updated` | 본인 | `channelId, muted, notify` | CH-08 |
| `thread_follow.updated` | 본인 | `rootId, following, lastReadReplySeq` | THR-04 |
| `thread_read.updated` | 본인 | `rootId, channelId, lastReadReplySeq, unreadThreadCount` (권위 있는 값) | THR-05 |
| `activity.created` | 본인 | `activity, unreadCount`. 리액션 묶음이 갱신되면 같은 `activity.id`로 다시 온다(덮어쓴다) | NOTI-02 |
| `activity.read` | 본인 | `ids \| null(전부), unreadCount` (권위 있는 값) | NOTI-02 |
| `draft.updated` | 본인 | `channelId, threadRootId, draft \| null` | MSG-10 |
| `user.updated` | 워크스페이스 전체 | `user` (프로필, 상태 메시지 `statusEmoji/Text/ExpiresAt`. 만료로 지워질 때도) | AUTH-06, PRES-03 |
| `member.joined` | 워크스페이스 전체 | `user` (초대 수락으로 새 멤버) | WS-03 |
| `member.deactivated` | 워크스페이스 전체 | `userId` | ADM-02 |
| `workspace.updated` | 워크스페이스 전체 | 설정 | WS-05 |
| `notification` | 본인 (알림을 띄울 클라이언트 1곳) | 알림 표시 정보 | NOTI-04 |
| `session.revoked` | 해당 세션 | 이 이벤트를 받으면 연결 종료 | AUTH-05, ADM-02 |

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
           - 구멍이 생기면 500ms 기다린 뒤 DB events에서 빠진 구간을 읽어 채운다
           - seq 순서대로 정렬한 다음, 연결별로 권한을 걸러서 보낸다
           - audience가 channel이면 연결의 사용자가 그 채널 멤버인지 메모리 캐시로 확인
           - 멤버십 캐시는 channel.member_* 이벤트로 갱신
```
- `audience` 필드: `{ kind: "workspace" }`, `{ kind: "channel", channelId }`, `{ kind: "user", userId }`
- **발행이 유실되는 경우**: 커밋은 됐는데 PUBLISH 전에 프로세스가 죽을 수 있다. 이때 **Gateway**가 seq 구멍으로 유실을 감지하고 DB에서 보충한다. 클라이언트는 권한으로 걸러진 이벤트만 받으므로 seq가 건너뛰는 게 정상이다. 그래서 구멍 감지는 클라이언트가 아니라 Gateway의 책임이다. 추가로 Worker가 1초마다 `published_at IS NULL`인 이벤트를 다시 보내는 보조 장치를 둔다.
- `events` 테이블은 **48시간만 보관**한다(일 단위 파티션, 오래된 파티션은 DROP).

> 📝 **03 요구사항 보정**: RT-02는 원래 "사용자별 `event_seq`"였는데, 이 설계에서는 **워크스페이스별 seq와 클라이언트의 워크스페이스별 커서**로 구현한다. 사용자마다 이벤트를 따로 쓰면(fan-out on write) 쓰기량이 멤버 수에 비례해 늘어나기 때문이다. 순서 보장과 유실 복구라는 목적은 같다. 03 문서의 RT-02와 RT-03은 이에 맞게 수정했다.

### 7.5 델타 동기화 (RT-03)
1. 클라이언트는 워크스페이스별로 마지막으로 적용한 `seq`를 기억한다.
2. 다시 연결하면 `subscribe { cursors }`를 보낸다. Gateway는 커서 이후 이벤트를 DB에서 500건씩 나눠 읽어, 권한으로 걸러서 보낸 뒤 `ready`를 보낸다. 권한은 **현재** 멤버십으로 거르되, 나 자신이 대상인 `channel.member_joined`/`member_left`는 현재 멤버십과 무관하게 보낸다(끊긴 동안 나간 채널을 사이드바에서 지울 수 있도록).
   - 한 연결의 subscribe는 차례대로(직렬) 처리하고, 10초에 5번을 넘으면 `error { code: 'RATE_LIMITED' }`를 보내고 그 프레임은 무시한다. 새 워크스페이스에 들어가 bootstrap을 받을 때 다시 구독하는 것은 정상 동작이다.
3. 연결이 살아 있는 동안 생긴 구멍은 Gateway가 메운다(§7.4). 클라이언트는 받은 이벤트 가운데 가장 큰 `seq`를 커서로 저장하기만 한다. `GET /sync?cursors=`는 WebSocket 연결을 쓸 수 없을 때(프록시 문제 등) 쓰는 폴백이다.
4. 커서가 보관 기간(48시간) 밖이거나 따라잡을 이벤트가 1만 건을 넘으면 `resync_required`를 보낸다. 클라이언트는 bootstrap을 다시 불러오고 TanStack Query 캐시를 무효화한다.
5. 메시지 목록 캐시는 `channel_seq` 기준으로 병합한다. 같은 `id`는 덮어쓰고, 비어 있는 구간은 화면에 다시 보일 때 불러온다.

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
- 배포할 때 연결을 끊으면서 `reconnect` 힌트를 보낸다. 클라이언트는 0~5초 사이 랜덤 시간 뒤에 다시 연결해서 접속이 한꺼번에 몰리지 않게 한다.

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
- 비활성화(ADM-02)는 **워크스페이스 단위**로 막는다. 해당 워크스페이스 접근만 막고 계정 자체는 그대로 둔다. 권한 가드가 멤버십 상태를 확인하고, Gateway는 그 워크스페이스 구독을 끊는다.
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
- 채널 접근 가능 여부(`channel.read`)는 요청 범위 캐시와 Redis 캐시(60초, 멤버십이 바뀌면 무효화)로 처리한다.

### 8.3 파일 업로드 (FILE-01 ~ 06)
```
Client ─POST /files {name,size,mime}─▶ API: 크기·권한 검사 → files INSERT(status=pending)
       ◀─ { fileId, uploadUrl(Presigned PUT, 15분) } ─
Client ─PUT uploadUrl (진행률 표시)──▶ Storage
Client ─POST /files/{id}/complete──▶ API: 객체 존재·크기 확인 → status=processing → 작업 등록
Worker: 앞부분 바이트로 실제 MIME 판별(file-type) → 이미지면 sharp로 썸네일 생성(360/720/1440) + EXIF 제거
        → width/height 기록 → status=ready → (메시지에 붙어 있으면) message.updated 이벤트
Client: 메시지를 보낼 때 fileIds를 함께 보낸다 → 서버가 소유자와 status를 검증하고 메시지에 연결한다
```
- 키 구조: `ws/{workspaceId}/files/{fileId}/original`, `.../thumb_360.webp`
- 업로드한 뒤 24시간 안에 메시지에 붙지 않은 파일은 Worker가 정리한다.
- 다운로드는 항상 API를 거쳐 권한을 검사한 뒤 5분짜리 서명 URL로 리다이렉트한다. 브라우저 캐시를 위해 썸네일 URL은 1시간 동안 재사용한다.

### 8.4 검색 (SRCH)
```ts
interface SearchProvider {
  indexMessage(doc: MessageDoc): Promise<void>;
  removeMessage(id: string): Promise<void>;
  searchMessages(q: ParsedQuery, accessibleChannelIds: string[], page: Cursor): Promise<Result>;
}
```
- **MVP 구현(PostgresSearchProvider)**: `messages.content_text`에 `pg_bigm` GIN 인덱스를 건다. 인덱싱은 트랜잭션 안에서 바로 반영되므로 SRCH-06의 5초 목표를 자연히 만족한다.
- **권한 필터**: 검색하는 시점에 내가 접근할 수 있는 채널 ID 목록(공개 채널 + 내 멤버십)을 계산해 `channel_id = ANY($ids)` 조건으로 넣는다(SRCH-06).
- **수식어 파싱**: `packages/shared/search-query.ts`에 두고 클라이언트와 서버가 함께 쓴다. 필터 UI와 수식어를 양방향으로 동기화하는 데 쓴다(SRCH-02).
- **정렬**: 관련도순은 `bigm_similarity`에 최신 가중치를 곱해서 계산하고, 최신순은 `created_at DESC`.
- **전환 기준**: 메시지가 1천만 건을 넘거나 p95가 1초를 넘으면 `MeilisearchProvider`로 바꾸고, Worker의 인덱싱 작업을 활성화한다.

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
 ── M2는 여기(1~2단계)까지. 3~5단계(푸시·DND·이메일)는 M3 ──
 3. DND 확인 → DND 중이면 푸시를 보내지 않는다 (NOTI-05)
 4. 전달 경로 결정 (Redis에 있는 사용자의 클라이언트 상태를 본다)
    - 해당 대화방에 포커스가 있는 클라이언트가 있으면 → 보내지 않는다
    - 연결된 클라이언트가 있으면 → 데스크톱 > 웹 순서로 고른 1곳에만 notification 이벤트를 보낸다
    - 연결된 클라이언트가 없으면 → Web Push (PushProvider)
 5. 이메일 지연 작업 등록 (delay 15분, NOTI-06) → 실행 시점에 아직 안 읽었으면 묶어서 발송 (1시간에 1통)
```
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
| jobs 아웃박스 처리 (알림 대상 계산, 초대 메일) | 상시 (`jobs:wake` + 1초 폴링) | MSG-03, NOTI-02, WS-03 |
| 만료된 상태 메시지 지우기 → `user.updated` | 1분 | PRES-03 |
| 90일 지난 Activity 삭제 | 1시간 | NOTI-02 |
| DND 스케줄 시작·종료 이벤트 | 1분 | NOTI-05 |
| 메시지에 붙지 않은 파일, 삭제된 파일 정리 | 1시간 | FILE-05 |
| 소프트 삭제한 지 30일 지난 메시지 본문 지우기 | 1일 | 03 §17 Q3 |
| 오래된 events 파티션 DROP | 1일 | §7.4 |
| 만료된 초대, 세션, 티켓 정리 | 1시간 | WS-03, AUTH-05 |

---

## 9. Provider 인터페이스

```ts
// packages/providers
export interface StorageProvider {
  createUploadUrl(key: string, mime: string, size: number, ttlSec: number): Promise<string>;
  createDownloadUrl(key: string, opts: { ttlSec: number; filename?: string; inline?: boolean }): Promise<string>;
  head(key: string): Promise<{ size: number } | null>;
  getRange(key: string, start: number, end: number): Promise<Buffer>;
  put(key: string, body: Buffer, mime: string): Promise<void>;
  delete(keys: string[]): Promise<void>;
}
export interface MailProvider   { send(msg: { to: string; subject: string; html: string; text: string }): Promise<void>; }
export interface AuthProvider   { getAuthorizeUrl(state: string, pkce: string): string; exchangeCode(code: string, verifier: string): Promise<OidcProfile>; }
export interface PushProvider   { send(sub: PushSubscription, payload: PushPayload): Promise<'ok' | 'gone'>; }
export interface SearchProvider { /* §8.4 */ }
```

| 환경변수 | 개발 | 운영 (연결 예정) |
|---|---|---|
| `WEAVE_STORAGE_DRIVER` | `s3` (SeaweedFS endpoint) | `s3` (S3 또는 사내 스토리지) |
| `WEAVE_MAIL_DRIVER` | `smtp` (Mailpit) | `smtp` / `ses` |
| `WEAVE_AUTH_OIDC_ISSUER` | Mock OAuth2 Server | Microsoft Entra ID (`https://login.microsoftonline.com/{tenant}/v2.0`) |
| `WEAVE_SEARCH_DRIVER` | `postgres` | `postgres` → `meilisearch` |
| `WEAVE_PUSH_VAPID_*` | 로컬 키 | 운영 키 |
| `WEAVE_DESKTOP_UPDATE_FEED` | `http://localhost:8090` | 사내 배포 서버 |
| `WEAVE_TRUST_PROXY` | `false` | 프록시 홉 수(예: `1`) 또는 프록시 IP·CIDR 목록. `true`(모두 신뢰)는 받지 않는다 |
| `WEAVE_JWT_SECRET` | `.env.example`의 개발용 값 | 비밀 저장소 값. 운영에서 개발용 값(`change-me` 포함)이면 기동하지 않는다 |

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

> 📝 **보정 (2026-12-08, M1 구현)**: 메시지 목록은 TanStack Query 대신 **Zustand 스토어**에 둔다. 실시간 이벤트·낙관적 항목·페이지 병합을 한 곳(`stores/workspace.ts`의 `reduceEvent`)에서 멱등하게 처리하기 위해서다. TanStack Query는 워크스페이스 목록, bootstrap, 채널 브라우저처럼 이벤트로 바뀌지 않는 조회에만 쓴다. 가상 스크롤(MSG-09)과 IndexedDB 대기열(RT-05)은 M1 잔여 작업에서 구현했다(아래 보정).
> 📝 **보정 (2026-12-08, MSG-09 처음 위치)**: 처음 위치(새 메시지 구분선 가운데·링크 메시지 가운데·맨 아래)는 행 높이를 재는 동안 바뀌므로, 매 프레임 측정값으로 목표 offset을 다시 계산해 3프레임 연속 그대로일 때 확정한다. 확정 전에는 스크롤로 과거·최신을 불러오지 않고 자동 읽음 처리도 하지 않는다. WebSocket 연결 시도에는 세대 번호를 두어 `stop()`→`start()` 사이의 오래된 시도가 소켓을 만들지 않는다(StrictMode 이중 effect에서 연결 2개가 남던 문제).
> 📝 **보정 (2026-12-08, MSG-09 가상 스크롤)**: TanStack Virtual로 메시지 행만 가상화한다(가변 높이, 실측). 과거 메시지가 위에 붙으면 화면 맨 위에 걸친 **메시지 행**(날짜 구분선·맨 위 안내 행 제외)을 기준으로 scrollTop을 옮겨 보던 자리를 유지한다. 행이 절대 위치라 날짜 구분선의 sticky가 동작하지 않으므로, 화면 맨 위 행의 날짜를 목록 위에 띄운다. 스크롤할 때마다 행이 DOM에 들어오므로 목록(`role="log"`)의 `aria-live`는 끄고, 새로 온 다른 사람 메시지는 목록 밖의 별도 알림 영역이 "이름: 내용"으로 읽는다. 측정(운영 빌드, 헤드리스 Chromium, 메시지 1만 건): 120px씩 스크롤 60fps(p95 20ms), DOM의 행 약 30개.
> 📝 **보정 (2026-12-08, NOTI-01)**: `read_state.updated`는 권위 있는 값이라 클라이언트는 max가 아니라 그 값으로 덮어쓴다("여기부터 안 읽음으로 표시"는 뒤로 옮긴다). 로컬 낙관적 처리와 `/read` 응답만 앞으로 이동(max)이다.
> 📝 **보정 (2026-12-08, 번들)**: 메시지 화면, 작성기(Tiptap·ProseMirror), 구문 강조(lowlight), 대화상자, 로그인 화면은 동적 import로 나눈다. 초기 청크에 남는 큰 것은 react-dom, react-router, zod(`@weave/shared` 배럴이 스키마를 모두 평가)다.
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

### 11.3 관측성
| 항목 | 도구 | 주요 지표 |
|---|---|---|
| 로그 | pino (JSON) → 사내 로그 시스템 | `requestId`, `userId`, `workspaceId` 포함 |
| 메트릭 | Prometheus (`/metrics`) | API p95, WS 연결 수, **이벤트 전달 지연**(커밋→수신), 큐 적체, 발행 누락 재전송 건수 |
| 트레이싱 | OpenTelemetry | API → DB → Redis → Gateway 구간 |
| 에러 | Sentry (가정) | web, desktop, server |
| 클라이언트 | 자체 이벤트 | 메시지 전송→확정 시간, 재연결 횟수, resync 횟수 |

---

## 12. 성능 목표 대응 (02 §4)

| 목표 | 설계상 대응 |
|---|---|
| 메시지 전달 p95 ≤ 300ms | REST 처리(~50ms) → 커밋 → Redis PUBLISH → Gateway 필터 → 전송. DB 왕복을 최소화하고, 알림 계산은 Worker로 넘긴다 |
| 채널 진입 p95 ≤ 500ms | `(channel_id, seq)` 인덱스, 50개 페이지, bootstrap 캐시, 이미 방문한 채널은 Query 캐시로 즉시 표시 |
| 검색 p95 ≤ 1s (100만 건) | pg_bigm GIN 인덱스 + `workspace_id`, 채널 조건 + LIMIT. 넘으면 Meilisearch로 전환 |
| 동시 접속 2,000명 | Gateway 2대(각 1만 연결 이상 처리 가능), 상태 없는 API 2대 이상 |
| 재연결 시 유실 없음 | events 로그 + 커서 + Gateway의 구멍 감지·보충 + `/sync` + resync 폴백 |

---

## 13. 테스트 전략

| 레벨 | 도구 | 범위 |
|---|---|---|
| 단위 | Vitest | 권한 정책, 검색 수식어 파서, 메시지 렌더러(XSS 케이스), 알림 대상 계산 |
| 통합 | Vitest + Testcontainers (PG, Redis, SeaweedFS) | API 엔드포인트, 트랜잭션, `channel_seq` 동시성, 이벤트 발행 |
| **권한** | 정책 테이블에서 자동 생성 | 03 §12의 모든 조합 × REST/WS/검색/파일 경로 (ADM-03) |
| 실시간 | 다중 클라이언트 시나리오 | 끊김·재연결, 이벤트 순서 뒤바뀜, Gateway 구멍 보충(PUBLISH 누락 주입), 같은 clientMsgId로 재전송 |
| E2E | Playwright (브라우저 2개 동시) | 핵심 흐름: 가입 → 워크스페이스 → 채널 → 메시지 → 스레드 → 검색 → 알림 |
| IME | Playwright + 조합 입력 이벤트 | 한글 조합 중 Enter (MSG-01) |
| 부하 | k6 (WebSocket) | 2,000 연결, 초당 50 메시지에서 전달 지연 p95 측정 |
| 데스크톱 | Playwright Electron | 알림 브리지, 딥링크, 트레이 |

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
| R4 | 데스크톱 코드 서명 인증서 | 확보 예정 | 8주차 |
| R5 | Web Push를 사내망에서 쓸 수 있는지 (외부 푸시 서비스 접근) | 쓸 수 있음. 막히면 데스크톱 알림에 의존 | 6주차 |
| R6 | 대형 채널(500명 이상) `@channel` 알림 폭주 | Worker 배치 처리 | 부하 테스트 |

---

## 16. 다음 단계
- `05-erd.md`: 전체 테이블, 컬럼, 인덱스, 제약 조건 (§5의 결정 반영)
- `06-design-system.md`: 자체 브랜드, 컬러·타이포 토큰, 핵심 컴포넌트
