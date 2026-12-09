# 데이터베이스 설계 (ERD)

> 기준 문서: [03-requirements.md](./03-requirements.md), [04-architecture.md](./04-architecture.md) §5
> 작성일: 2026-12-08 · 갱신: 2026-12-09 (M3 점검, ADM 점검, UX 단계 점검: `users.locale`·0014, OPS: `audit_logs`·0015·0016, 안정화 점검: 외부 작업 임대·`job-sent`, C7: 보관 기간 §3.9·0017) · 상태: **초안 (v0.7)**
> DB: PostgreSQL 17 + 확장 `pg_bigm`, `citext` · ORM: Drizzle (`packages/db`)

---

## 1. 공통 규칙

| 항목 | 규칙 |
|---|---|
| 테이블·컬럼 이름 | `snake_case`. 테이블은 복수형 |
| PK | `id uuid` (UUIDv7, 애플리케이션에서 생성). 조인 테이블은 복합 PK |
| 시각 | `timestamptz`, UTC로 저장. 기본값 `now()` |
| 공통 컬럼 | `created_at`, 필요하면 `updated_at`(트리거 없이 애플리케이션이 갱신) |
| 소프트 삭제 | `deleted_at timestamptz NULL`. 조회 쿼리는 기본으로 `deleted_at IS NULL` 조건을 붙인다 |
| 테넌트 컬럼 | 워크스페이스에 속한 모든 테이블에 `workspace_id`를 둔다. 인덱스는 `workspace_id`를 선두 컬럼으로 한다 (04 §5.5) |
| Enum | PostgreSQL `enum` 대신 `text + CHECK` 제약을 쓴다. 마이그레이션이 쉽다 |
| 외래키 | 모두 선언한다. 삭제는 소프트 삭제가 기본이라 `ON DELETE`는 대부분 `RESTRICT`이고, 예외는 표에 따로 적는다 |
| JSON | 구조가 자주 바뀌는 설정, 본문(`content_json`)만 `jsonb`로 둔다. 검색이나 조인에 쓰는 값은 컬럼으로 뺀다 |

---

## 2. 전체 관계도

PDF에서 읽을 수 있게 영역별 그림 4개로 나눈다(한 그림에 테이블 10개 이하). 여러 그림에 나오는 `users`·`workspaces`·`channels`·`messages`는 같은 테이블이다.

📝 보정(2026-12-09): 그림 하나에 테이블 24개를 넣었더니 PDF에서 글자가 너무 작아 영역별로 나눴다. 관계는 바꾸지 않았고, M3에서 생긴 관계(`files`→`users` 아바타, `push_subscriptions`→`sessions`)를 더했다.

**2-A. 계정 · 워크스페이스**
```mermaid
erDiagram
    users ||--o{ auth_identities : "SSO 연결"
    users ||--o{ sessions : ""
    users ||--o{ auth_tokens : "인증/재설정"
    users ||--o{ push_subscriptions : "Web Push"
    sessions ||--o{ push_subscriptions : "세션 종료 시 삭제"
    users ||--o{ workspace_members : ""
    workspaces ||--o{ workspace_members : ""
    workspaces ||--o{ workspace_allowed_domains : ""
    workspaces ||--o{ workspace_invites : ""
    workspaces ||--o{ invite_links : ""
    workspaces ||--o{ workspace_slug_history : ""
    workspaces ||--o{ audit_logs : "관리 감사"
    users ||--o{ audit_logs : "조치한 사람·대상"
```

**2-B. 대화방 · 메시지 · 파일**
```mermaid
erDiagram
    workspaces ||--o{ channels : ""
    channels ||--o{ channel_members : ""
    users ||--o{ channel_members : ""
    channels ||--o{ messages : ""
    users ||--o{ messages : "작성"
    messages ||--o{ messages : "스레드 답글 (thread_root_id)"
    messages ||--o{ reactions : ""
    messages ||--o{ message_mentions : ""
    messages ||--o{ files : "첨부"
    users ||--o{ files : "올림 (아바타 원본 포함)"
```

**2-C. 스레드 · 알림 · 개인 데이터**
```mermaid
erDiagram
    messages ||--o{ thread_followers : "루트 메시지"
    users ||--o{ thread_followers : ""
    users ||--o{ mention_inbox : "받은 멘션"
    messages ||--o{ mention_inbox : ""
    users ||--o{ activities : "받은 Activity"
    users ||--o{ drafts : ""
    channels ||--o{ drafts : ""
    users ||--o{ recent_searches : ""
```

**2-D. 실시간 이벤트 · 작업 아웃박스**
```mermaid
erDiagram
    workspaces ||--|| workspace_event_counters : "seq 발급"
    workspaces ||--o{ events : "48시간 보관"
    workspaces ||--o{ jobs : "작업 (사용자 단위 작업은 NULL)"
```

### 2.1 도메인별 테이블 목록

| 도메인 | 테이블 | 대략적인 행 수 (1년, 사용자 2,000명 기준) |
|---|---|---|
| 계정 | `users`, `auth_identities`, `sessions`, `auth_tokens`, `push_subscriptions` | 수천 ~ 수만 |
| 워크스페이스 | `workspaces`, `workspace_members`, `workspace_allowed_domains`, `workspace_invites`, `invite_links`, `workspace_slug_history`, `audit_logs` | 수십 ~ 수천 (감사 로그는 관리 조치 수만큼, 지우지 않는다) |
| 대화방 | `channels`, `channel_members` | 수천 ~ 수십만 |
| 메시지 | `messages`, `message_mentions`, `reactions`, `files` | **메시지 약 500만**(1인당 하루 10건 × 250일) |
| 스레드·알림 | `thread_followers`, `mention_inbox`, `activities` | 수백만 |
| 개인 | `drafts`, `recent_searches` | 수만 |
| 실시간 | `workspace_event_counters`, `events` (48시간 보관), `jobs` (작업 아웃박스) | 이벤트 수십만 (상시), jobs는 처리되면 지워져 거의 비어 있다 |

---

## 3. 테이블 정의

### 3.1 계정 / 인증

#### `users`
| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| id | uuid | PK | |
| email | citext | NOT NULL, UNIQUE | 대소문자 구분 없음 |
| email_verified_at | timestamptz | NULL | AUTH-01 |
| password_hash | text | NULL | Argon2id. SSO 전용 계정이면 NULL |
| name | text | NOT NULL, 1~80자 | 실명 |
| display_name | text | NULL, ≤80자 | 표시 이름. NULL이면 name을 쓴다 |
| title | text | NULL, ≤100자 | 직함 |
| timezone | text | NOT NULL, 기본값 `'Asia/Seoul'` | IANA 이름 |
| locale | text | NULL, CHECK (`'ko'`,`'en'`), 기본값 `'ko'` | UX-07 화면 언어. NULL = 브라우저 언어를 따른다(사용자가 고름). `PATCH /me`로 바꾸고 본인에게만 보인다(`MeDto`). 서버가 쓰는 곳(Web Push 일반 문구)은 NULL이면 한국어 (0014) |
| avatar_key | text | NULL | 스토리지 키 접두어 `users/{uid}/avatar/v{버전}`. 그 아래 32/72/192.webp |
| avatar_version | int | NOT NULL, 기본값 0 | AUTH-06 아바타를 바꾸거나 지울 때마다 +1. URL 경로에 들어가 캐시를 무효화한다 (0009) |
| status_emoji | text | NULL | PRES-03 |
| status_text | text | NULL, ≤100자 | |
| status_expires_at | timestamptz | NULL | Worker가 만료 처리 |
| presence_manual | text | NULL, CHECK (`'away'`) | 수동 자리비움 (PRES-01). 실시간 상태는 Redis에 있다 |
| dnd_until | timestamptz | NULL | 수동 DND (NOTI-05) |
| dnd_schedule | jsonb | NULL | `{ "mon": ["22:00","08:00"], ... }`. 사용자 시간대 기준 |
| preferences | jsonb | NOT NULL, 기본값 `'{}'` | 테마, 알림 소리, 미리보기 숨김, 트레이 동작 등 |
| failed_login_count | int | NOT NULL, 기본값 0 | **사용하지 않음**. AUTH-02 잠금은 Redis `rl:login-email:{sha256(email)}`로 판정한다(§5). 다음 정리 마이그레이션에서 삭제 예정 |
| locked_until | timestamptz | NULL | **사용하지 않음** (위와 같음) |
| created_at / updated_at | timestamptz | | |

> 상태 메시지와 DND는 **사용자 단위**(모든 워크스페이스 공통)로 둔다. 알림 설정은 워크스페이스마다 다르므로 `workspace_members`에 둔다.

#### `auth_identities`: SSO 연결 (AUTH-04)
| 컬럼 | 타입 | 제약 |
|---|---|---|
| id | uuid | PK |
| user_id | uuid | FK → users, ON DELETE CASCADE |
| provider | text | NOT NULL (`'google'`, `'oidc:{issuer}'`) |
| subject | text | NOT NULL, IdP의 sub |
| email | citext | NOT NULL |
| created_at | timestamptz | |
- UNIQUE `(provider, subject)`

#### `sessions` (AUTH-02, AUTH-05)
| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| id | uuid | PK | JWT의 `sid` |
| user_id | uuid | FK → users | |
| family_id | uuid | NOT NULL | Refresh 토큰을 교체해도 바뀌지 않는 계열 ID. 재사용이 감지되면 계열 전체를 폐기 |
| refresh_token_hash | text | NOT NULL, UNIQUE | SHA-256 |
| prev_refresh_token_hash | text | NULL | 직전 Refresh 토큰 해시. 여러 탭의 거의 동시 갱신용: 교체 후 30초 안에 직전 토큰이 오면 세션을 폐기하지 않고 Access만 새로 준다(쿠키는 그대로). 30초가 지나면 재사용으로 보고 폐기 (AUTH-02) |
| rotated_at | timestamptz | NULL | 마지막 Refresh 토큰 교체 시각 (유예 판정 기준) |
| client_type | text | CHECK (`'web'`,`'desktop'`) | |
| user_agent | text | | |
| ip | inet | | 마지막 접속 IP |
| last_seen_at | timestamptz | NOT NULL | |
| expires_at | timestamptz | NOT NULL | 30일 |
| revoked_at | timestamptz | NULL | |
| revoked_reason | text | NULL | `logout`, `password_reset`, `admin`, `reuse_detected` |
| created_at | timestamptz | | |
- INDEX `(user_id) WHERE revoked_at IS NULL`

#### `auth_tokens`: 이메일 인증, 비밀번호 재설정 (AUTH-01, AUTH-03)
| 컬럼 | 타입 | 제약 |
|---|---|---|
| id | uuid | PK |
| user_id | uuid | FK → users, ON DELETE CASCADE |
| purpose | text | CHECK (`'verify_email'`, `'reset_password'`) |
| token_hash | text | UNIQUE |
| expires_at | timestamptz | NOT NULL |
| used_at | timestamptz | NULL |
| created_at | timestamptz | |

#### `push_subscriptions`: Web Push (NOTI-04)
| 컬럼 | 타입 | 제약 |
|---|---|---|
| id | uuid | PK |
| user_id | uuid | FK → users, ON DELETE CASCADE |
| session_id | uuid | FK → sessions, ON DELETE CASCADE. 세션이 끝나면 구독도 지운다 |
| endpoint | text | UNIQUE |
| p256dh / auth | text | NOT NULL |
| user_agent | text | NULL. 설정 화면 표시용 (0009) |
| failure_count | int | NOT NULL, 기본값 0. 연속 발송 실패 수, 5가 되면 지운다. 404/410(gone)이면 바로 지운다 (0009) |
| created_at / last_used_at | timestamptz | |
- INDEX `(user_id, created_at)` (0010). 사용자당 20개 — 넘으면 오래된 것부터 지운다(애플리케이션)
- 같은 endpoint를 다시 등록하면 그 행을 갱신한다(다른 사용자·세션이면 넘겨받는다)

---

### 3.2 워크스페이스

#### `workspaces`
| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| id | uuid | PK | |
| name | text | NOT NULL, 1~50자 | |
| slug | citext | NOT NULL, UNIQUE, CHECK `^[a-z0-9-]{3,30}$` | WS-01 |
| icon_key | text | NULL | 아이콘 webp 접두 경로 `ws/{wid}/icon/v{버전}` (WS-05) |
| icon_version | int | NOT NULL, 기본값 0 | 아이콘을 바꿀 때마다 +1. 서명 URL 경로에 들어간다 (0013) |
| owner_id | uuid | FK → users | 소유자는 1명 (ADM-01) |
| settings | jsonb | NOT NULL | 아래 참고 |
| created_at / updated_at | timestamptz | | |

`settings` 기본값:
```json
{
  "whoCanInvite": "members",          // "members" | "admins"     (WS-03)
  "whoCanCreateChannels": "members",  // "members" | "admins"     (CH-01)
  "maxFileSizeMb": 100,               //                          (FILE-01)
  "defaultChannelIds": []             // 새 멤버가 자동으로 들어갈 채널. #general은 항상 포함 (WS-03)
}
```

#### `workspace_members`
| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| workspace_id | uuid | PK, FK | |
| user_id | uuid | PK, FK | |
| role | text | CHECK (`'owner'`,`'admin'`,`'member'`) | |
| status | text | CHECK (`'active'`,`'deactivated'`,`'left'`) | ADM-02, WS-06 |
| notify_default | text | CHECK (`'all'`,`'mentions'`,`'none'`), 기본값 `'mentions'` | NOTI-03 전역 설정 |
| notify_threads | text | CHECK (`'all'`,`'mentions'`), 기본값 `'all'` | |
| notify_keywords | text[] | 기본값 `'{}'`, 최대 20개, 하나 50자 이하(CHECK `weave_text_array_max_len(...) <= 50`, 0010) | 키워드 알림 |
| email_notify | boolean | 기본값 true | NOTI-06 |
| last_email_notified_at | timestamptz | NULL | 1시간에 1통 제한 |
| joined_at | timestamptz | NOT NULL | |
| deactivated_at / deactivated_by | timestamptz / uuid | NULL | |
| last_active_at | timestamptz | NULL | 관리자 화면 표시용 (ADM-01). 5분 단위로 갱신 |
- INDEX `(user_id) WHERE status = 'active'`: 내 워크스페이스 목록
- 소유자와 `role='owner'`의 일관성은 애플리케이션이 보장한다. `workspaces.owner_id`가 원본이다.
- 비활성화(ADM-02)해도 `channel_members`는 그대로 둔다(재활성화하면 이전 멤버십이 복원된다). 대신 알림·검색·멤버 목록 등은 `status = 'active'`로 거른다. 나가기(WS-06)는 DM을 뺀 채널 멤버십에 `left_at`을 넣는다
- 다시 초대로 들어오면(`left` → `active`) `role`을 `'member'`로 되돌린다(03 §17 Q7 잠정)
- `last_active_at`: 워크스페이스 경로 요청을 받을 때 갱신한다(Redis `wm-active:{wid}:{uid}` 5분에 한 번)

#### `workspace_allowed_domains` (WS-04)
| 컬럼 | 타입 | 제약 |
|---|---|---|
| workspace_id | uuid | PK, FK |
| domain | citext | PK, 예: `company.com` |
| created_by / created_at | uuid / timestamptz | |
- INDEX `(domain)`: 가입할 때 참여할 수 있는 워크스페이스를 찾는 데 쓴다

#### `workspace_invites`: 이메일 초대 (WS-03)
| 컬럼 | 타입 | 제약 |
|---|---|---|
| id | uuid | PK |
| workspace_id | uuid | FK |
| email | citext | NOT NULL |
| token_hash | text | UNIQUE |
| invited_by | uuid | FK → users |
| expires_at | timestamptz | 7일 |
| accepted_at / accepted_user_id | timestamptz / uuid | NULL |
| revoked_at | timestamptz | NULL |
| created_at | timestamptz | |
- UNIQUE `(workspace_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL`: 아직 처리되지 않은 초대는 이메일당 1개만 둔다. 다시 초대하면 기존 초대를 갱신한다.

#### `invite_links` (WS-03)
| 컬럼 | 타입 | 제약 |
|---|---|---|
| id | uuid | PK |
| workspace_id | uuid | FK |
| token | text | UNIQUE. URL에 그대로 노출되므로 32바이트 이상의 무작위 값 |
| created_by | uuid | FK |
| expires_at | timestamptz | NULL이면 무제한 |
| max_uses | int | NULL이면 무제한 |
| use_count | int | 기본값 0 |
| revoked_at | timestamptz | NULL |
| created_at | timestamptz | |

#### `workspace_slug_history` (WS-05)
| 컬럼 | 타입 | 제약 |
|---|---|---|
| old_slug | citext | PK |
| workspace_id | uuid | FK |
| changed_at | timestamptz | 30일이 지나면 Worker가 삭제 |
- 30일 안의 이전 slug는 다른 워크스페이스가 새로 쓰거나 바꿔 가질 수 없다(`SLUG_TAKEN`). 같은 워크스페이스가 이전 slug로 되돌아가면 그 행을 지운다. `GET /workspaces/by-slug/{slug}`가 이 표로 새 slug를 알려준다
- 기간(30일)은 `TIMINGS.slugRedirectTtlMs`. 워크스페이스당 최근 3개만 남긴다(`SLUG_HISTORY_PER_WORKSPACE`, 오래된 것부터 삭제). slug 변경은 워크스페이스당 하루 5번(`rl:slug-change:{wid}`)

#### `audit_logs`: 관리 감사 로그 (ADM-01, ADM-02, WS-05 · 09 §4.4)
| 컬럼 | 타입 | 제약 |
|---|---|---|
| id | uuid | PK (UUIDv7) |
| workspace_id | uuid | FK `workspaces` (`NO ACTION`: 감사 행이 있으면 워크스페이스를 지울 수 없다) |
| actor_id | uuid | FK `users` (`NO ACTION`), 조치한 사람 |
| action | text | CHECK `member.role_changed` · `member.deactivated` · `member.reactivated` · `workspace.ownership_transferred` · `workspace.slug_changed` · `workspace.settings_changed` |
| target_user_id | uuid NULL | FK `users`. 설정 조치는 NULL |
| details | jsonb | 기본 `{}`. 바뀐 값 before/after만 (비밀번호·토큰·본문 없음) |
| request_id | text NULL | API 요청 ID (로그와 대조) |
| ip | text NULL | 요청 IP (`WEAVE_TRUST_PROXY` 기준) |
| created_at | timestamptz | |
- 인덱스 `audit_logs_ws_created (workspace_id, created_at DESC)`.
- 관리 조치와 **같은 트랜잭션**에서 넣는다(`modules/workspaces/audit.repo.ts` `recordAudit`). 권한 거절·값이 그대로인 요청은 남기지 않는다.
- 추가 전용: 행 트리거 `audit_logs_append_only`(0015)가 `UPDATE`·`DELETE`를, 문장 트리거 `audit_logs_no_truncate`(0016, `weave_audit_logs_no_truncate()`)가 `TRUNCATE`(다른 테이블의 `TRUNCATE … CASCADE` 포함)를 막는다. 예외는 같은 트랜잭션에서 `weave.allow_audit_truncate = 'on'`을 켠 개발 DB 초기화(`resetData`)뿐이다. 트리거를 끄거나 예외를 켜는 것은 운영 역할 분리로 막는다(앱 역할은 `INSERT`·`SELECT`만, 09 §4.4, 08 D-DBROLE). 보관은 무기한(08 D-AUDIT).
- `events`에 두지 않은 이유: `events`는 48시간 뒤 파티션째 지워지는 실시간 전달용이다(§3.7).

---

### 3.3 대화방

#### `channels`
| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| id | uuid | PK | |
| workspace_id | uuid | FK, NOT NULL | |
| type | text | CHECK (`'public'`,`'private'`,`'dm'`,`'group_dm'`) | |
| name | text | NULL. 채널이면 필수, DM이면 NULL. CHECK 이름 규칙 (CH-01) | |
| topic | text | NULL, ≤250자 | |
| purpose | text | NULL, ≤250자 | |
| is_general | boolean | 기본값 false | `#general`: 삭제·보관·나가기 불가 |
| dm_key | text | NULL | DM/그룹 DM 멤버 user_id를 정렬해 이은 값의 SHA-256 (CH-06, CH-07) |
| created_by | uuid | FK → users | 채널 생성자 권한 판단 (03 §12 권한 매트릭스) |
| archived_at / archived_by | timestamptz / uuid | NULL | CH-05 |
| **last_seq** | bigint | NOT NULL, 기본값 0 | 메시지 순번 카운터. 모든 메시지가 올린다 (04 §5.1) |
| **last_unread_seq** | bigint | NOT NULL, 기본값 0 | 안 읽음으로 칠 마지막 메시지 seq (04 §5.2) |
| last_message_at | timestamptz | NULL | 사이드바 최근 활동순 정렬 |
| member_count | int | NOT NULL, 기본값 0 | 채널 브라우저 표시, `@channel` 확인 대화상자 (MSG-03) |
| created_at / updated_at | timestamptz | | |

제약 / 인덱스
- UNIQUE `(workspace_id, name) WHERE type IN ('public','private')`: 채널 이름 중복 금지
- UNIQUE `(workspace_id, dm_key) WHERE dm_key IS NOT NULL`: 같은 멤버 구성의 DM은 하나만
- UNIQUE `(workspace_id) WHERE is_general`: 워크스페이스마다 general 채널 1개
- CHECK `(type IN ('dm','group_dm')) = (dm_key IS NOT NULL)`
- INDEX `(workspace_id, type, name) WHERE archived_at IS NULL`: 채널 브라우저
- GIN `name gin_bigm_ops`: 채널 검색, 빠른 전환기

#### `channel_members`
| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| channel_id | uuid | PK, FK | |
| user_id | uuid | PK, FK | |
| workspace_id | uuid | NOT NULL | 비정규화. 내 채널 목록 조회 |
| **last_read_seq** | bigint | NOT NULL, 기본값 0 | 읽음 위치 (NOTI-01) |
| notify | text | CHECK (`'default'`,`'all'`,`'mentions'`,`'none'`), 기본값 `'default'` | 대화방별 알림 설정 (NOTI-03) |
| muted | boolean | 기본값 false | 사이드바 흐리게 표시 (CH-08) |
| joined_at | timestamptz | NOT NULL | |
| left_at | timestamptz | NULL | 소프트 삭제. 다시 들어오면 NULL로 되돌린다 |
| hidden_at | timestamptz | NULL | DM을 사이드바에서 숨김. 새 메시지가 오면 NULL로 되돌린다 |
- INDEX `(workspace_id, user_id) WHERE left_at IS NULL`: bootstrap 때 내 대화방 목록
- INDEX `(channel_id) WHERE left_at IS NULL`: 멤버 목록, 알림 대상 계산
- 비공개 채널에서 나간 멤버는 `left_at`이 있으므로 접근이 막힌다(CH-04). 검색 권한 계산도 `left_at IS NULL`만 본다(SRCH-06).

---

### 3.4 메시지

#### `messages`
| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| id | uuid | PK | UUIDv7 |
| workspace_id | uuid | NOT NULL | |
| channel_id | uuid | FK, NOT NULL | |
| **seq** | bigint | NOT NULL | 대화방 안 순번 (`channels.last_seq`에서 발급) |
| user_id | uuid | FK, NULL | 시스템 메시지면 NULL |
| kind | text | CHECK (`'user'`,`'system'`) | |
| system_type | text | NULL | `member_joined`, `member_left`, `topic_changed`, `renamed`, `archived` 등 (CH-02, CH-04) |
| system_data | jsonb | NULL | 예: `{ "userIds": [...], "old": "...", "new": "..." }`. 연속된 참여 메시지는 렌더링할 때 묶는다 |
| client_msg_id | uuid | NULL | 멱등 키 (MSG-01) |
| thread_root_id | uuid | FK → messages, NULL | NULL이면 루트 메시지 |
| also_send_to_channel | boolean | 기본값 false | THR-03 |
| content_json | jsonb | NULL | Tiptap 문서. 렌더링 원본 |
| content_text | text | NOT NULL, 기본값 `''`, ≤40,000자 | 검색, 미리보기용 일반 텍스트 |
| has_files | boolean | 기본값 false | `has:file` 검색 (SRCH-02) |
| has_links | boolean | 기본값 false | `has:link` 검색 |
| reply_count | int | 기본값 0 | 루트 메시지만 사용 (THR-02). 지워지지 않은 답글 수 — 답글을 지우면 남은 답글로 다시 계산한다 |
| reply_participant_ids | uuid[] | 기본값 `'{}'`, 최대 5개 | 최근 참여자 (오래된 → 최근 순. 다시 쓴 사람은 맨 뒤로) |
| last_reply_at | timestamptz | NULL | |
| last_reply_seq | bigint | NULL | 스레드 안 읽음 판단 (THR-05) |
| edited_at | timestamptz | NULL | MSG-05 |
| deleted_at / deleted_by | timestamptz / uuid | NULL | MSG-06. 30일 뒤 본문을 지운다(`content_json` NULL, `content_text` `''`, 행은 묘비로 남김, §3.9) |
| created_at | timestamptz | NOT NULL | |

제약 / 인덱스
| 이름 | 정의 | 용도 |
|---|---|---|
| `uq_messages_channel_seq` | UNIQUE `(channel_id, seq)` | 순서 보장, `?around=` 점프 |
| `uq_messages_client` | UNIQUE `(channel_id, user_id, client_msg_id)` | 중복 전송 방지 (RT-05) |
| `ix_messages_channel_timeline` | `(channel_id, seq DESC) WHERE thread_root_id IS NULL OR also_send_to_channel` | 채널 본문 무한 스크롤 (MSG-09) |
| `ix_messages_thread` | `(thread_root_id, seq) WHERE thread_root_id IS NOT NULL` | 스레드 답글 (THR-01) |
| `ix_messages_author` | `(workspace_id, user_id, created_at DESC)` | `from:@user` 검색 |
| `ix_messages_search` | GIN `(content_text gin_bigm_ops) WHERE deleted_at IS NULL` | 한글 부분 일치 검색 (SRCH-01) |
| `messages_deleted_unpurged` | `(deleted_at) WHERE deleted_at IS NOT NULL AND (content_json IS NOT NULL OR content_text <> '')` (0017) | 지운 지 30일 지난 본문 정리 대상(§3.9). 본문을 지우면 인덱스에서 빠진다 |
| `ck_thread_flag` | CHECK `NOT also_send_to_channel OR thread_root_id IS NOT NULL` | |
| `ck_system` | CHECK `(kind = 'system') = (user_id IS NULL)` | |

> **파티셔닝**: 1년 기준 약 500만 행이라 MVP에서는 하지 않는다. 5천만 행이 넘으면 `workspace_id` 해시 파티셔닝이나 `created_at` 범위 파티셔닝을 검토한다.

#### `message_mentions` (MSG-03)
| 컬럼 | 타입 | 제약 |
|---|---|---|
| message_id | uuid | FK → messages, ON DELETE CASCADE |
| kind | text | CHECK (`'user'`,`'channel'`,`'here'`) |
| user_id | uuid | NULL. kind=`'user'`일 때 필수 |
| workspace_id | uuid | 규칙 2. 0004에서 추가(NULL 허용) → 0005에서 기존 행 채움 → NOT NULL은 다음 정리 마이그레이션 |
| notified_at | timestamptz | NULL. 이 대상에게 알린 시각. **NULL인 행만 알림 대상** — 편집으로 뺐다 다시 넣어도 다시 알리지 않는다 (0007, 기존 행은 0008에서 메시지 시각으로 채움) |
| removed_at | timestamptz | NULL. 편집으로 문서에서 빠진 멘션. 행은 지우지 않는다(알림 이력 보존). **현재 멘션 = `removed_at IS NULL`** (검색 `@`·필터도 이 조건을 쓴다) |
- UNIQUE `(message_id, kind, COALESCE(user_id, '00000000-0000-0000-0000-000000000000'))`
- 대화방 멤버가 아닌(워크스페이스 멤버인) 사람을 멘션해도 저장한다(알림은 보내지 않는다, MSG-03). 워크스페이스 활성 멤버가 아닌 ID는 저장하지 않는다. 메시지당 사람 멘션 100명까지.
- 편집하면(MSG-05) 이전 멘션과 비교해서 **새로 추가된 멘션에만** 알림을 보낸다.

#### `reactions` (MSG-07)
| 컬럼 | 타입 | 제약 |
|---|---|---|
| message_id | uuid | PK, FK, ON DELETE CASCADE |
| emoji | text | PK. 단축 이름(`thumbsup`). 피부톤은 `thumbsup::skin-tone-2` 형식 |
| user_id | uuid | PK, FK |
| workspace_id | uuid | NOT NULL |
| created_at | timestamptz | |
- INDEX `(message_id, emoji, created_at)`: 앞쪽 10명, 누른 사람 목록(누른 순서)
- 메시지당 이모지 종류 50개 제한은 애플리케이션이 검사한다(메시지 행을 `FOR UPDATE`로 잠가서 경쟁에 안전하게).
- 메시지 목록을 조회할 때는 `(message_id, emoji)`로 묶어서 `count`, 내가 눌렀는지, 앞쪽 사용자 10명을 함께 가져온다.

#### `files` (FILE-01 ~ 06)
| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| id | uuid | PK | |
| workspace_id | uuid | NULL | 아바타 원본(`purpose=avatar`)만 NULL — CHECK `(workspace_id IS NULL) = (purpose = 'avatar')` (0011) |
| uploader_id | uuid | FK → users | |
| purpose | text | NOT NULL, CHECK (`'attachment'`,`'avatar'`,`'workspace_icon'`), 기본값 `'attachment'` | 메시지 첨부 / 아바타 원본 (0009) / 워크스페이스 아이콘 원본 (0013, WS-05) |
| message_id | uuid | FK → messages, NULL | 메시지에 붙기 전에는 NULL |
| channel_id | uuid | NULL | 메시지에 붙을 때 채운다. 권한 검사, 파일 목록 |
| name | text | NOT NULL, ≤255자 | 원래 파일명 |
| mime_declared | text | | 클라이언트가 알려준 형식 |
| mime_detected | text | NULL | 서버가 판별한 형식 (FILE-06) |
| size | bigint | NOT NULL | |
| storage_key | text | NOT NULL, UNIQUE | `ws/{wid}/files/{fid}/original` |
| status | text | CHECK (`'pending'`,`'processing'`,`'ready'`,`'failed'`) | |
| width / height | int | NULL | 이미지 자리를 미리 잡는 데 쓴다 (FILE-02) |
| thumb_sizes | int[] | 기본값 `'{}'` | 만들어진 썸네일 크기 |
| preview_kind | text | CHECK (`'image'`,`'pdf'`,`'video'`,`'none'`) | 미리보기 방식. **판별한 형식**으로만 정한다 |
| attachment_only | boolean | NOT NULL, 기본값 false | FILE-06 인라인 미리보기 금지(실행 파일, SVG·HTML·XML). 항상 attachment로 내려준다 (0009) |
| sort_order | smallint | 기본값 0 | 메시지 안 첨부 순서 |
| attached_at | timestamptz | NULL | |
| deleted_at | timestamptz | NULL | 24시간 유예 후 스토리지(원본·썸네일)와 행을 삭제 |
| deleted_by | uuid | FK → users, NULL | 첨부를 지운 사람 (0009) |
| created_at | timestamptz | | |
- INDEX `(channel_id, created_at DESC) WHERE deleted_at IS NULL AND message_id IS NOT NULL`: 대화방 파일 목록 (FILE-04)
- INDEX `(created_at) WHERE message_id IS NULL`: 메시지에 붙지 않은 파일 정리
- GIN `(name gin_bigm_ops)`: 파일명 검색 (SRCH-04)
- 부분 INDEX `(deleted_at) WHERE deleted_at IS NOT NULL` (0010): 유예가 지난 파일 정리
- 부분 INDEX `files_message (message_id) WHERE message_id IS NOT NULL` (0017): 메시지의 첨부 찾기(삭제·본문 정리)
- 키: 업로드(브라우저가 PUT) `ws/{wid}/uploads/{fid}` → 완료하면 불변 `ws/{wid}/files/{fid}/original`로 복사, 썸네일 `ws/{wid}/files/{fid}/thumb_{360|720|1440}.webp`. 아바타 업로드 `users/{uid}/avatar/uploads/{fid}` → `users/{uid}/avatar/originals/{fid}`. `storage_key`는 불변 키다

---

### 3.5 스레드 / 알림

#### `thread_followers` (THR-04, THR-05)
| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| thread_root_id | uuid | PK, FK → messages | |
| user_id | uuid | PK, FK | |
| workspace_id | uuid | NOT NULL | |
| following | boolean | 기본값 true | 직접 해제하면 false. 행을 남겨 두어야 다시 자동 팔로우되지 않는다 |
| last_read_reply_seq | bigint | 기본값 0 | |
| last_reply_at | timestamptz | NULL | 비정규화. 스레드 목록 최근 활동순 정렬 |
| updated_at | timestamptz | | |
- INDEX `(workspace_id, user_id, last_reply_at DESC) WHERE following`: 스레드 모아보기
- 안 읽은 스레드: `messages.last_reply_seq > thread_followers.last_read_reply_seq`

#### `mention_inbox`: 읽지 않은 멘션 (뱃지 숫자)
| 컬럼 | 타입 | 제약 |
|---|---|---|
| user_id | uuid | PK |
| message_id | uuid | PK, FK, ON DELETE CASCADE |
| workspace_id | uuid | NOT NULL |
| channel_id | uuid | NOT NULL |
| seq | bigint | NOT NULL. 메시지 seq |
| thread_root_id | uuid | NULL |
| created_at | timestamptz | |
- INDEX `(user_id, workspace_id, channel_id)`: 대화방별 멘션 수
- 부분 INDEX `(user_id, thread_root_id, seq) WHERE thread_root_id IS NOT NULL`: 스레드 읽음(THR-05)에서 그 스레드의 멘션 삭제
- 행은 API가 아니라 **Worker**(`notify.message` 작업)가 넣는다. 넣으면 `read_state.updated`로 멘션 수를 알린다
- 읽음 위치가 앞으로 가면 `DELETE ... WHERE user_id=? AND channel_id=? AND seq <= ? AND thread_root_id IS NULL`
- DM은 모든 메시지를 멘션처럼 뱃지에 센다. 그래서 DM 메시지도 수신자의 mention_inbox에 넣는다.

#### `activities` (NOTI-02)
| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| id | uuid | PK | |
| workspace_id | uuid | NOT NULL | |
| user_id | uuid | NOT NULL | 받는 사람 |
| kind | text | CHECK (`'mention'`,`'channel_mention'`,`'reaction'`,`'thread_reply'`) | |
| message_id | uuid | FK, ON DELETE CASCADE | |
| channel_id | uuid | FK → channels, NULL | 메시지의 대화방 (필터·이동·권한 확인을 조인 없이). 0005에서 기존 행 채움, NOT NULL은 다음 정리 마이그레이션 |
| thread_root_id | uuid | NULL | 답글이면 루트 |
| actor_id | uuid | NULL | 리액션한 사람(묶음이면 마지막 사람), 답글 작성자, 멘션한 사람 |
| actor_count | int | NOT NULL, 기본값 1, CHECK ≥ 1 | 리액션 묶음에 들어간 사람 수 |
| actor_ids | uuid[] | NOT NULL, 기본값 `'{}'`, 최대 10개 | 묶음의 앞쪽 사람들 (표시용) |
| emoji | text | NULL | |
| read_at | timestamptz | NULL | |
| created_at | timestamptz | | |
- INDEX `(user_id, workspace_id, created_at DESC)`
- INDEX `(user_id, workspace_id) WHERE read_at IS NULL`: 안 읽은 Activity 수
- 부분 INDEX `(user_id, message_id, emoji, created_at DESC) WHERE kind = 'reaction'`: 1시간 묶음 대상 찾기
- 리액션은 같은 메시지와 이모지에 대해 **1시간 안에 생긴 것을 한 행으로 묶어** 갱신한다(`actor_count`+1, `actor_ids`에 추가, `read_at`을 다시 NULL로). 리액션이 몰려도 행이 폭증하지 않는다. 자기 메시지에 단 자기 리액션은 기록하지 않는다.
- 행은 Worker(`notify.message`, `notify.reaction` 작업)가 넣는다.
- 90일이 지난 행은 Worker가 삭제한다.

---

### 3.6 개인 데이터

#### `drafts` (MSG-10)
| 컬럼 | 타입 | 제약 |
|---|---|---|
| user_id | uuid | FK |
| channel_id | uuid | FK |
| thread_root_id | uuid | NULL. 스레드 입력창의 임시 저장 |
| workspace_id | uuid | NOT NULL |
| content_json | jsonb | NOT NULL |
| updated_at | timestamptz | |
- UNIQUE `(user_id, channel_id, COALESCE(thread_root_id, '00000000-0000-0000-0000-000000000000'))`
- INDEX `(user_id, workspace_id, updated_at DESC)`: bootstrap(최근 200개)
- 메시지를 보내면 그 입력창(대화방 또는 스레드)의 행을 같은 트랜잭션에서 지운다.

#### `recent_searches` (SRCH-05)
| 컬럼 | 타입 | 제약 |
|---|---|---|
| user_id | uuid | PK |
| workspace_id | uuid | PK |
| query | text | PK, ≤200자 |
| searched_at | timestamptz | |
- 사용자와 워크스페이스마다 최대 10개. 넣을 때 오래된 것부터 지운다.

---

### 3.7 실시간 이벤트

#### `workspace_event_counters`
| 컬럼 | 타입 | 제약 |
|---|---|---|
| workspace_id | uuid | PK, FK |
| last_seq | bigint | NOT NULL, 기본값 0 |

- 워크스페이스별로 연속된 seq를 발급한다(ADR-02). **트랜잭션 마지막에** `UPDATE ... RETURNING`으로 실행해서 행 락을 잡는 시간을 줄인다.
- 행 락은 커밋할 때까지 유지된다. 그래서 seq 순서와 커밋 순서가 항상 같고, 롤백하면 카운터도 함께 되돌아가 구멍이 생기지 않는다. 결과적으로 Gateway가 보는 구멍은 **PUBLISH 유실이나 도착 순서 뒤바뀜** 때문에만 생긴다(04 §7.4).
- 용량 한계: 워크스페이스의 쓰기가 이 행 하나로 직렬화된다. 사내 규모(워크스페이스당 초당 수십 건)에서는 문제가 없다. 한계에 다다르면 대화방 단위 스트림으로 나눌지 검토한다(§7 R2).

#### `events`: 48시간 보관, 일 단위 파티션
| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| workspace_id | uuid | PK | |
| seq | bigint | PK | |
| created_at | timestamptz | PK, 파티션 키 | |
| type | text | NOT NULL | 04 §7.3 이벤트 카탈로그 |
| audience_kind | text | CHECK (`'workspace'`,`'channel'`,`'user'`) | |
| audience_id | uuid | NULL | channel_id 또는 user_id |
| payload | jsonb | NOT NULL | |
| published_at | timestamptz | NULL | PUBLISH 성공 후 비동기로 기록. Worker가 NULL인 행을 다시 보낸다 |
```sql
CREATE TABLE events ( ... , PRIMARY KEY (workspace_id, seq, created_at) )
  PARTITION BY RANGE (created_at);
-- Worker가 매일 내일 파티션을 만들고, 3일 전 파티션을 DROP한다
CREATE INDEX ix_events_unpublished ON events (created_at) WHERE published_at IS NULL;
```
- 커서 이후 이벤트를 다시 보내는 쿼리(04 §7.5): `WHERE workspace_id = $1 AND seq > $2 ORDER BY seq LIMIT 10001`. 결과가 10,001건이면 `resync_required`를 보낸다.
- 개인 이벤트(`read_state.updated`, `draft.updated`, `me.updated`)도 해당 워크스페이스 스트림에 기록한다. 이렇게 해야 재연결할 때 함께 복구된다.
- 워크스페이스에 속하지 않는 이벤트(`session.revoked`)는 기록하지 않고 Redis `user:{id}`로만 보낸다.

---

### 3.8 작업 아웃박스

#### `jobs` (04 §8.7)
| 컬럼 | 타입 | 제약 | 설명 |
|---|---|---|---|
| id | uuid | PK | UUIDv7 |
| workspace_id | uuid | NULL | 사용자 단위 작업(`avatar.process`)만 NULL (0011) |
| kind | text | CHECK (`'notify.message'`,`'notify.reaction'`,`'mail.invite'`,`'file.process'`,`'avatar.process'`,`'notify.email'`,`'notify.push'`,`'workspace_icon.process'`) (0013) | |
| payload | jsonb | NOT NULL | 작업 입력. `mail.invite`는 초대 토큰 원문을 담는다(처리되면 행과 함께 지워진다) |
| run_at | timestamptz | NOT NULL, 기본값 now() | 실패하면 2^attempts초 뒤로 미룬다 |
| attempts | int | NOT NULL, 기본값 0 | 5번 실패하면 하루 뒤로 미루고 오류 로그 |
| last_error | text | NULL | 마지막 오류 요약 (쿼리 본문·params는 넣지 않는다) |
| dead_at | timestamptz | NULL | 5번 실패해 포기한 작업(0007). 처리기가 건너뛰고, payload의 `token`은 지운다. 부분 INDEX `(run_at) WHERE dead_at IS NULL` (0008) |
| created_at | timestamptz | | |
- INDEX `(run_at)`
- API는 도메인 쓰기와 **같은 트랜잭션**에서 넣는다(커밋되면 반드시 처리된다). Worker는 `SELECT … FOR UPDATE SKIP LOCKED LIMIT 1` → 처리 → 행 삭제 → 이벤트 기록을 한 트랜잭션에서 한다(정확히 한 번 반영).
- 외부 처리기(`notify.push`)는 **임대** 방식이다: 짧은 트랜잭션에서 `run_at = now() + 60초`(`EXTERNAL_LEASE_SEC`), `attempts + 1`로 바꿔 커밋 → 트랜잭션 밖에서 발송 → 성공하면 Redis `job-sent:{id}`(§5)를 남기고 행 삭제. 발송 중 Worker가 죽으면 60초 뒤 다시 보인다(최소 한 번). 실패 기록은 `WHERE attempts = <임대한 값>`일 때만 한다(04 §8.5 보정).

### 3.9 보관 기간 (Worker 정리, 04 §8.7)

기간은 `apps/server/src/common/defaults/provisional.ts`(08 §2 D-Q3·D-RETENTION) 한 곳에 있다. 정리 코드는 `apps/server/src/jobs/retention.ts`·`cron.ts`.

| 대상 | 보관 | 정리 방법 |
|---|---|---|
| 삭제한 메시지 본문 (`messages.deleted_at`) | 삭제 후 **30일** (D-Q3) | `content_json` NULL, `content_text` `''`, `has_files`·`has_links` false. 행·seq·스레드·답글 수는 묘비로 남긴다. 배치 500건(한 문장), 실행당 최대 20배치. 이벤트·감사 로그 없음 |
| ↳ 그 메시지의 첨부 (`files`) | 위와 같음 | 지움 표시가 없으면 메시지 삭제 시각으로 표시 → `file-cleanup`이 스토리지(원본·썸네일·업로드 키)와 행 삭제 |
| ↳ 남은 `notify.push` 작업 (dead 포함, 미리보기 본문) | 위와 같음 | 행 삭제 |
| 메시지에 붙지 않은 업로드(완료 안 한 presign 포함) | 24시간 + 지움 유예 24시간 | `file-cleanup` (FILE-01) |
| `workspace_invites`, `invite_links` | 만료 또는 폐기 후 **30일** (D-RETENTION, 문서에 정한 값이 없어 잠정) | 행 삭제. 그 뒤 그 토큰은 410 대신 404. 만료 없이 횟수만 다 쓴 링크는 남는다 |
| `sessions` | 만료 또는 폐기 후 **7일** | 행 삭제(`push_subscriptions` CASCADE) |
| `auth_tokens` | 만료 또는 사용 후 **7일** | 행 삭제 |
| `activities` 90일, `workspace_slug_history` 30일, `events` 3일 파티션 | 각 절 | 기존 작업 |
| `audit_logs` | 무기한 (D-AUDIT) | 지우지 않는다 |
| 속도 제한·로그인 잠금·WS 티켓·`revoked:{sid}` | Redis TTL (§5) | DB에 없음 |

- 임시 저장(`drafts`)은 보내지 않은 본인 입력이라 대상이 아니다. 편집 이력 테이블은 없다(편집은 덮어쓴다).
- 검색: pg_bigm이 `content_text`를 직접 검색하므로 본문을 지우면 검색에서도 사라진다(이미 `deleted_at IS NULL` 조건으로 빠져 있다). 외부 색인 Provider가 생기면 `removeMessage`를 부른다.

---

## 4. 주요 쿼리 패턴

### 4.1 메시지 전송 트랜잭션 (MSG-01)
```sql
BEGIN;
-- 1) 멱등성 확인: 이미 있으면 기존 행을 돌려주고 끝낸다
SELECT * FROM messages WHERE channel_id=$cid AND user_id=$uid AND client_msg_id=$cmid;

-- 2) 순번 발급 (채널 행 락)
UPDATE channels
   SET last_seq = last_seq + 1,
       last_unread_seq = CASE WHEN $counts_unread THEN last_seq + 1 ELSE last_unread_seq END,
       last_message_at = CASE WHEN $counts_unread THEN now() ELSE last_message_at END
 WHERE id = $cid AND archived_at IS NULL
RETURNING last_seq;                                  -- → $seq

-- 3) 메시지, 멘션, 첨부
INSERT INTO messages (...) VALUES (..., $seq, ...);
INSERT INTO message_mentions ...;
UPDATE files SET message_id=$mid, channel_id=$cid, attached_at=now()
 WHERE id = ANY($fileIds) AND uploader_id=$uid AND message_id IS NULL AND status='ready';

-- 4) 스레드 답글이면 루트 메시지 요약 갱신, 자동 팔로우
UPDATE messages SET reply_count = reply_count + 1, last_reply_at = now(), last_reply_seq = $seq,
       reply_participant_ids = (…최근 5명…) WHERE id = $root;
INSERT INTO thread_followers (...) ON CONFLICT DO NOTHING;   -- 직접 해제한 행(following=false)은 건드리지 않는다

-- 5) 보낸 사람 읽음 위치 갱신
UPDATE channel_members SET last_read_seq = GREATEST(last_read_seq, $seq) WHERE channel_id=$cid AND user_id=$uid;

-- 6) 이벤트 기록 (마지막에 실행해서 락 보유 시간을 줄인다)
UPDATE workspace_event_counters SET last_seq = last_seq + 1 WHERE workspace_id=$wid RETURNING last_seq;
INSERT INTO events (...);   -- message.created (+ thread.updated)
COMMIT;
-- 3)~5) 사이에 INSERT INTO jobs (kind='notify.message', payload={messageId, mentions}) — 같은 트랜잭션 (§3.8)
-- 커밋 후: Redis PUBLISH, LPUSH jobs:wake (mention_inbox, activities는 Worker가 처리)
```
`$counts_unread`는 `kind='user' AND (thread_root_id IS NULL OR also_send_to_channel)`일 때 참이다.

### 4.2 bootstrap: 사이드바 (WS-02, CH-08)
```sql
SELECT c.id, c.type, c.name, c.last_seq, c.last_unread_seq, c.last_message_at,
       cm.last_read_seq, cm.notify, cm.muted,
       (c.last_unread_seq > cm.last_read_seq) AS has_unread,
       (SELECT count(*) FROM mention_inbox mi
         WHERE mi.user_id = $uid AND mi.channel_id = c.id) AS mention_count
  FROM channel_members cm
  JOIN channels c ON c.id = cm.channel_id
 WHERE cm.workspace_id = $wid AND cm.user_id = $uid
   AND cm.left_at IS NULL AND cm.hidden_at IS NULL AND c.archived_at IS NULL;
```
> `mention_count`는 상관 서브쿼리 대신 `mention_inbox`를 `GROUP BY channel_id`로 한 번만 집계해서 합친다. 위 쿼리는 이해를 돕기 위한 형태다.

### 4.3 메시지 목록 (MSG-09)
```sql
-- 위로 스크롤: ?before=
SELECT * FROM messages
 WHERE channel_id = $cid AND seq < $before
   AND (thread_root_id IS NULL OR also_send_to_channel)
 ORDER BY seq DESC LIMIT 50;
-- 점프: ?around= → seq < $s 25개 UNION seq >= $s 25개
```
삭제된 메시지는 `deleted_at IS NOT NULL AND reply_count > 0`이면 placeholder로 반환하고, 그 밖에는 응답에서 뺀다(MSG-06). 이 조건 때문에 `deleted_at`은 인덱스 조건이 아니라 결과 필터로 처리한다.

### 4.4 접근 가능한 채널 계산 (ADM-03, SRCH-06)
```sql
SELECT id FROM channels
 WHERE workspace_id = $wid AND type = 'public'
UNION
SELECT channel_id FROM channel_members
 WHERE workspace_id = $wid AND user_id = $uid AND left_at IS NULL;
```
지금은 캐시하지 않고 요청마다 계산한다. 검색(§4.5)은 이 목록을 따로 만들지 않고 같은 조건을 쿼리 안 하위 쿼리로 넣는다. Redis 캐시(`acl:{wid}:{uid}`, 60초)는 부하 테스트에서 필요할 때 넣는다(04 §8.2).

### 4.5 검색 (SRCH-01, SRCH-02)
```sql
SELECT m.id, m.channel_id, m.seq, m.user_id, m.created_at, m.thread_root_id,
       bigm_similarity(m.content_text, $q) AS score
  FROM messages m
 WHERE m.workspace_id = $wid
   AND m.kind = 'user'
   AND m.channel_id IN (SELECT c.id FROM channels c                -- 4.4 조건을 쿼리 안에서 (검색할 때 계산)
         WHERE c.workspace_id = $wid AND (c.type = 'public' OR EXISTS (
           SELECT 1 FROM channel_members cm WHERE cm.workspace_id = $wid
              AND cm.channel_id = c.id AND cm.user_id = $uid AND cm.left_at IS NULL)))
   AND m.deleted_at IS NULL
   AND m.content_text LIKE likequery($q)            -- pg_bigm 인덱스를 탄다
   -- 수식어: AND m.user_id = $from / AND m.channel_id = $in / AND m.created_at < $before
   --         AND m.has_files / AND m.has_links / AND m.thread_root_id IS NOT NULL
 ORDER BY score * exp(-extract(epoch FROM now() - m.created_at) / 7776000) DESC   -- 90일 최신성 감쇠
 LIMIT 21;                                          -- 20개 + 다음 페이지가 있는지 확인용 1개
```
- 검색어를 공백으로 나눠 단어마다 `LIKE`를 AND로 묶는다. `"정확한 문구"`는 따옴표 안 문자열 전체로 `LIKE` 한다.
- 검색어가 1글자면 bigm 인덱스 효율이 떨어진다. 이때는 최근 90일 범위로 제한하고 "검색어를 2글자 이상 입력하면 더 정확합니다" 안내를 보여준다.
- 쿼리는 트랜잭션 안에서 `SET LOCAL statement_timeout = 3000`으로 3초 제한을 둔다. 검색어(단어·"문구")는 합쳐 10개까지. 관련도순은 offset 커서로 1,000번째까지, 최신순은 `(created_at, id)` 커서(`ORDER BY created_at DESC, id DESC`).
- 📝 보정(2026-12-09, M3 구현): 권한 조건을 미리 계산한 `ANY($accessible_ids)` 배열에서 쿼리 안 하위 쿼리(`IN (SELECT … EXISTS …)`)로 바꿨다(04 §8.4).

### 4.6 읽음 처리 (NOTI-01)
```sql
UPDATE channel_members SET last_read_seq = $seq
 WHERE channel_id = $cid AND user_id = $uid AND last_read_seq < $seq;   -- 앞으로만 이동
DELETE FROM mention_inbox
 WHERE user_id = $uid AND channel_id = $cid AND thread_root_id IS NULL AND seq <= $seq;
-- + read_state.updated 이벤트 (audience=user)
```
"여기부터 안 읽음으로 표시"(`/unread`)는 `last_read_seq`를 직접 지정한다. mention_inbox는 복원하지 않는다. 이 한계는 03에 명시한다.

---

## 5. Redis 키 구조

| 키 | 타입 | TTL | 용도 |
|---|---|---|---|
| `ws:{wid}` | Pub/Sub 채널 | – | 워크스페이스 이벤트 (04 §7.4) |
| `user:{uid}` | Pub/Sub 채널 | – | 개인 이벤트, `session.revoked` |
| `presence` | Pub/Sub 채널 | – | 값은 userId. 그 사용자 상태가 바뀌었을 수 있다는 신호 → 게이트웨이가 다시 계산해 `presence.watch` 중인 연결에만 보낸다. 프레즌스는 사용자 단위라 워크스페이스별 채널을 쓰지 않는다 |
| `presence:manual:{uid}` | String `away` | – | PRES-01 수동 자리비움. 원본은 `users.presence_manual` |
| `eph:{wid}` | Pub/Sub 채널 | – | 기록하지 않는 입력 중 신호(PRES-02). 게이트웨이가 그 대화방 멤버 연결에만 보낸다 |
| `dnd:last:{uid}` | String (끝 시각 ISO 또는 빈 값) | 7일 | NOTI-05 마지막으로 알린 방해금지 상태. 바뀔 때만 `user.updated` |
| `jobs:wake` | List | – (최대 100개로 자름) | API가 커밋 후 넣어 Worker의 BRPOP을 깨운다. 값은 의미 없다 (작업은 `jobs` 테이블) |
| `presence:conn:{uid}` | Hash `{connId → json}` | 90초 (heartbeat 때 연장) | 연결별 상태: `clientType`, `state`(active/idle/hidden), `focusWid`, `focusChannelId`, `lastActiveAt`, `seenAt`, `closedAt`. 끊긴 연결은 `closedAt`을 남기고 30초 뒤 지운다(offline 유예) |
| `revoked:{sid}` | String | 15분 | 폐기된 세션 (04 §8.1) |
| `ws-ticket:{ticket}` | String → `{uid, sid}` | 30초 | WebSocket 접속 티켓 (GETDEL로 1회만 사용) |
| `acl:{wid}:{uid}` | Set | 60초 | 접근할 수 있는 채널 ID. **쓰지 않음**(§4.4) — 11주차 부하 테스트에서 캐시 없이 목표를 지켜 넣지 않기로 했다(04 §8.2) |
| `job-sent:{id}` | String `1` | 1시간 | 외부 작업(`notify.push`) 완료 표시. 임대가 끝나 다시 가져간 작업이 이미 보낸 것이면 보내지 않고 행만 지운다(§3.8, 04 §8.5) |
| `rl:{scope}:{key}` | String (카운터) | 구간 길이 | Rate limit (ADM-04). `SET NX EX` + `INCR`를 MULTI 하나로 |
| `wm-active:{wid}:{uid}` | String `1` | 5분 | ADM-01 `workspace_members.last_active_at` 갱신 간격. `SET NX EX 300`이 성공할 때만 DB를 고친다(`WorkspaceGuard`) |
| `rl:reauth:{uid}` | String (카운터) | 15분 | ADM-01 소유권 이전 비밀번호 재확인, 15분에 5번 |
| `rl:slug-change:{wid}` | String (카운터) | 24시간 | WS-05 slug 변경, 워크스페이스당 하루 5번 |
| `rl:login-email:{sha256(email)}` | String (카운터) | 15분 (5번째 실패 시점부터 다시 15분) | AUTH-02 로그인 잠금. argon2 검증 **전에** INCR로 판정, 5회 초과 시도는 검증 없이 423. 성공하면 삭제. 계정이 없는 이메일도 같은 규칙 |
| `bull:*` | BullMQ | – | **쓰지 않음.** M3의 파일 후처리·푸시·이메일 다이제스트도 PG `jobs` 아웃박스(§3.8, 레인별 동시 실행)로 처리한다. 처리량이 부족해지면 다시 검토 |

---

## 6. 마이그레이션 / 시드

- Drizzle Kit으로 마이그레이션 파일을 만들어 `packages/db/migrations`에 커밋한다. 빈 DB 적용은 `packages/db` 통합 테스트(`db.integration.test.ts`)가 검사한다. **롤백 스크립트(down)는 없다 — 전진 전용**이고, 모든 마이그레이션은 이전 코드와 함께 동작하게 만든다(확장 → 배포 → 축소). 배포를 되돌릴 때는 코드만 되돌리고, 스키마 오류는 새 마이그레이션으로 고친다(09 §6.4).
  > 📝 **보정(2026-12-09 OPS)**: "CI에서 롤백 스크립트를 검증한다"는 구현된 적이 없어 고쳤다. 이유: Drizzle Kit은 down을 만들지 않고, 손으로 쓴 down은 데이터 손실 위험이 커서 전진 전용 규칙으로 대신한다.
- 확장 기능은 첫 마이그레이션에서 켠다: `CREATE EXTENSION IF NOT EXISTS citext; CREATE EXTENSION IF NOT EXISTS pg_bigm;`
- `pg_bigm` GIN 인덱스, 부분 인덱스, `events` 파티션은 Drizzle 스키마로 표현하기 어려워서 **SQL 마이그레이션 파일로 직접** 작성한다.
- 운영 DB에 인덱스를 추가할 때는 `CREATE INDEX CONCURRENTLY`를 쓴다(별도 마이그레이션, 트랜잭션 밖에서 실행).
- 시드(`pnpm db:seed`): 사용자 30명, 워크스페이스 2개, 대화방 24개(채널 14개(워크스페이스별 `#general` 포함, 비공개 3개) + DM 8개(나에게 보내기 포함) + 그룹 DM 2개), 메시지 약 1만 건(스레드, 리액션, 파일 메타데이터, 멘션 포함). 고정 난수라 매번 같은 데이터가 나온다. 부하 테스트용 시드(`pnpm db:seed:load`)는 메시지 100만 건이고 약 5분 걸린다.
- **구현 결과 (2026-12-08)**: 마이그레이션은 `0000_extensions`(직접) → `0001_init`(Drizzle Kit) → `0002_search_events`(직접: pg_bigm GIN 3개, COALESCE UNIQUE 2개, `events` 파티션, `weave_ensure_event_partitions()`/`weave_drop_old_event_partitions()` 함수). 파티션을 미리 못 만든 경우에 대비해 `events_default` 파티션을 안전망으로 둔다.
- **현재 마이그레이션 (2026-12-09, 18개)**: M1 `0000`~`0003`(세션 갱신 유예) · M2 `0004_m2_threads_reactions_activity`, `0005_m2_backfill_partial_indexes`, `0006_jobs_mail_invite`, `0007_mention_notified_jobs_dead`, `0008_backfill_mentions_notified` · M3 `0009_m3_files_push_avatar_jobs`, `0010_m3_keyword_len_check`, `0011_m3_user_level_files_jobs`(아바타 원본·`avatar.process`의 `workspace_id` NULL 허용), `0012_jobs_notify_push` · ADM `0013_adm_workspace_icon`(`workspaces.icon_version`, `files.purpose='workspace_icon'`, `jobs.kind='workspace_icon.process'`) · UX-07 `0014_ux07_users_locale`(`users.locale` NULL 허용 + CHECK `users_locale`, `NOT VALID` 뒤 `VALIDATE`, 목록 밖 값은 `en%`→`en`·`ko%`→`ko`·그 밖 NULL로 정리) · OPS `0015_ops_audit_logs`(`audit_logs` + 추가 전용 트리거), `0016_ops_audit_truncate_guard`(TRUNCATE 차단 문장 트리거) · C7 `0017_retention_purge_indexes`(부분 인덱스 `messages_deleted_unpurged`·`files_message`, §3.9. 트랜잭션 안이라 CONCURRENTLY가 아니다 — 운영 데이터가 큰 뒤라면 따로 만든다).
- **검색 성능 기준선** (메시지 100만 건, 로컬 Docker, 캐시가 데워진 상태, 05 §4.5 쿼리 그대로): 흔한 검색어(워크스페이스의 약 5%가 일치) 관련도순 260ms · 최신순 135ms, 드문 검색어 179ms, 결과 없음 14ms. SRCH-01 목표(p95 1초)를 만족한다. 시드 문장 종류가 적어 실제 분포와 다르므로 운영 데이터로 다시 잰다.
- **M4 QA 측정 (2026-12-09, `tests/e2e/specs/perf/srch01.spec.ts`, 메시지 1,000,014건)**: p95 647ms(M3 649ms), 관련도순 "배포" p95 681ms(M3 815ms). 결과가 많은 검색어가 여전히 가장 느리다(04 §8.4, 00 열린 질문).

---

## 7. 확인 필요 / 리스크

| # | 항목 | 내용 |
|---|---|---|
| R1 | pg_bigm을 쓸 수 있는지 | **개발 환경은 해결**: `infra/postgres` 이미지(pg_bigm 1.2)에서 2글자 한글 검색이 GIN 인덱스를 타는 것을 확인했다(2026-12-08, CI에서도 매번 검사). 운영 DB는 04 §15 R2와 같다. 못 쓰면 `ix_messages_search`, 파일명·채널명 인덱스를 `pg_trgm`으로 바꾼다. 다만 pg_trgm은 3글자 단위라 한글 2글자 검색어 효율이 떨어지므로 Meilisearch 전환을 앞당긴다 |
| R2 | 워크스페이스 이벤트 카운터 경합 | 워크스페이스당 쓰기가 초당 200건을 넘으면 부하 테스트로 확인하고, 대화방 단위 스트림으로 나눌지 검토한다. 11주차 k6(워크스페이스당 초당 약 12건)에서는 조용할 때 문제없었고, **CPU 경합 때 이 행의 잠금 대기(`Lock/transactionid`)가 병목으로 보였다**. 먼저 할 개선(카운터 UPDATE와 `events` INSERT를 한 문장으로)은 09 §7.6 |
| R3 | `channels` 행 락 | 활발한 대형 채널(초당 20건 이상)에서 대기 시간을 측정한다. 문제가 되면 seq 발급을 Redis `INCR`로 옮기는 안을 검토한다(구멍이 생겨도 되는 구조로 바꿔야 함) |
| R4 | "안 읽음으로 표시"와 멘션 뱃지 | 되돌린 구간의 멘션 뱃지는 복원하지 않는다. 03 NOTI-01에 이 동작을 명시한다 |
| R5 | 삭제된 메시지 본문을 30일 보관하는 것 | 사내 보안 정책(즉시 파기 요구 여부)을 확인한다 (03 §17 Q3). 30일 뒤 본문을 지우는 Worker 작업은 구현됨(`deleted-message-purge`, §3.9, 04 §8.7). 기간을 바꾸면 `provisional.ts` 한 곳 |
