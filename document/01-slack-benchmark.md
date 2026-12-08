# Slack 벤치마킹 리포트

> 목적: Slack 스타일의 팀 메신저**세아위브(Sae-A Weave)**를 만들기 위해 Slack의 제품 구조·핵심 기능·UX 패턴·기술 아키텍처를 분석하고, 경쟁 제품과 비교하여 MVP 범위를 도출한다.
> 작성일: 2026-12-08

> ⚠️ 기능과 UX 패턴은 참고하되, 이름·로고·색상 팔레트·아이콘 등 Slack 고유의 브랜드 자산은 사용하지 않고 자체 아이덴티티로 만든다.

---

## 1. 제품 개요

| 항목 | 내용 |
|---|---|
| 카테고리 | 업무용 실시간 협업 메신저 (Team Chat / ChatOps) |
| 핵심 가치 | 이메일을 대체하는 **채널 기반**의 투명한 커뮤니케이션, 업무 도구 통합 허브 |
| 주요 사용자 | 스타트업 ~ 엔터프라이즈 팀, 개발 조직, 외부 파트너 협업 |
| 플랫폼 | Web, Desktop(Electron), iOS, Android |
| 수익 모델 | Freemium (Free → Pro → Business+ → Enterprise Grid), 사용자당 월 과금 |

### 1.1 Slack이 성공한 이유 (벤치마킹 포인트)
1. **채널 중심 구조** – 1:1 대화보다 공개 채널을 기본으로 하여 정보가 공유·검색됨
2. **스레드** – 메인 채널의 흐름을 해치지 않고 하위 논의를 분리
3. **강력한 검색** – 과거 대화가 조직의 지식베이스 역할
4. **통합(Integrations)** – GitHub, Jira, Google Drive 등 외부 알림을 한 곳으로 모음
5. **즐거운 UX** – 이모지 리액션, 커스텀 이모지, 가벼운 톤의 마이크로카피
6. **빠른 체감 속도** – 낙관적 UI 업데이트, 실시간 동기화

---

## 2. 정보 구조 (Information Architecture)

```
Organization (Enterprise)
└── Workspace (워크스페이스)
    ├── Members (멤버 / 게스트)
    ├── Channels (채널)
    │   ├── Public  (#general, #random ...)
    │   ├── Private (🔒)
    │   └── Shared  (Slack Connect – 외부 조직과 공유)
    │       └── Messages
    │           ├── Thread replies
    │           ├── Reactions
    │           ├── Files / Attachments
    │           └── Pins / Bookmarks
    ├── Direct Messages (1:1)
    ├── Group DMs (최대 9명)
    ├── Huddles / Clips (음성·영상)
    ├── Canvas / Lists (문서·리스트)
    └── Apps & Workflows
```

### 2.1 화면 레이아웃 (데스크톱)

```
┌────┬──────────────────┬──────────────────────────────┬────────────────┐
│ WS │  Sidebar         │  Channel Header (#name, 주제) │                │
│ 전 │  ─ Home          ├──────────────────────────────┤  Right Panel   │
│ 환 │  ─ DMs           │                              │  (스레드 /      │
│ 바 │  ─ Activity      │   Message List               │   멤버 정보 /   │
│    │  ─ Later         │   (날짜 구분선, 그룹핑)        │   파일 상세)    │
│ ●  │  ──────────      │                              │                │
│ ●  │  Channels        │                              │                │
│ +  │   # general      ├──────────────────────────────┤                │
│    │   # dev  (bold)  │  Composer (서식, 첨부, @, 😀)  │                │
│    │  Direct messages │                              │                │
└────┴──────────────────┴──────────────────────────────┴────────────────┘
        상단: 전역 검색 바 / 히스토리 이동 / 프로필·상태
```

- **3~4단 레이아웃**: 워크스페이스 레일 → 사이드바 → 메시지 영역 → 우측 패널(필요 시)
- 읽지 않은 채널은 **굵게**, 멘션은 **빨간 숫자 뱃지**
- 사이드바 섹션은 사용자가 커스텀(드래그 정렬, 섹션 생성, 접기) 가능

---

## 3. 핵심 기능 분석

### 3.1 메시징
| 기능 | 상세 | 중요도 |
|---|---|---|
| 텍스트 메시지 | 마크다운 유사 서식(굵게, 기울임, 취소선, 코드, 코드블록, 인용, 리스트) | ★★★ |
| 메시지 편집/삭제 | "(편집됨)" 표시, 삭제 시 스레드 있으면 placeholder 유지 | ★★★ |
| 멘션 | `@user`, `@channel`, `@here`, `@everyone`, 유저 그룹 `@dev-team` | ★★★ |
| 채널 링크 | `#channel` 자동 링크 | ★★ |
| 스레드 | 답글 수·참여자 아바타·마지막 답글 시간 표시, "채널에도 보내기" 옵션 | ★★★ |
| 이모지 리액션 | 메시지당 다중 리액션, 누가 눌렀는지 툴팁 | ★★★ |
| 커스텀 이모지 | 워크스페이스별 이미지 업로드 | ★ |
| 파일 공유 | 드래그&드롭, 붙여넣기, 이미지 미리보기, 코드 스니펫 | ★★★ |
| 링크 미리보기 (Unfurl) | OpenGraph 기반 카드 | ★★ |
| 메시지 고정 / 북마크 | 채널 상단 고정, 개인 "나중에 보기(Later)" | ★★ |
| 예약 전송 | 지정 시간 발송 | ★ |
| 리마인더 | `/remind`, 메시지별 "나중에 알림" | ★ |
| 임시 저장(Draft) | 채널 전환 시 작성 중 메시지 유지 | ★★ |

### 3.2 채널
- 생성 / 이름 변경 / 주제(Topic)·설명(Purpose) 설정 / 보관(Archive)
- 공개 ↔ 비공개 전환 (공개→비공개만 가능)
- 채널 브라우저: 전체 공개 채널 검색·참여
- 채널별 알림 설정: 모든 메시지 / 멘션만 / 끔(Mute)
- 시스템 메시지: "OOO님이 채널에 참여했습니다"

### 3.3 사용자 & 프레즌스
- 프로필: 이름, 표시 이름, 직함, 시간대, 프로필 사진, 연락처
- **상태(Status)**: 이모지 + 텍스트 + 만료 시간 (예: 🌴 휴가 중 – 금요일까지)
- **프레즌스**: 활성(초록 점) / 자리비움(빈 원) / 방해금지(DND, zzz)
- **입력 중 표시**: "OOO님이 입력 중..."
- 시간대 표시: 상대방 현지 시간 노출

### 3.4 알림
- 데스크톱 푸시, 모바일 푸시, 이메일 다이제스트
- 키워드 알림 (내 이름 외 특정 단어)
- 방해금지 스케줄 (예: 22:00~08:00)
- 데스크톱 활성 시 모바일 푸시 억제 (중복 알림 방지)
- **Activity 탭**: 멘션·리액션·스레드 답글을 한 곳에 모음

### 3.5 검색
- 전체 메시지·파일·채널·사람 통합 검색
- 검색 수식어: `from:@user`, `in:#channel`, `before:`, `after:`, `has:link`, `has:file`, `is:thread`
- 결과 필터 UI, 최근 검색어, 검색 결과에서 원문 위치로 점프

### 3.6 파일
- 업로드, 미리보기(이미지/PDF/동영상), 파일 브라우저
- 무료 플랜은 용량·보관기간 제한

### 3.7 음성/영상 (Huddles)
- 채널·DM에서 원클릭 음성 대화, 화면 공유, 가벼운 참여/이탈
- WebRTC 기반 → MVP 이후 단계 추천

### 3.8 확장성 (Apps / Bots / Workflows)
- **Incoming Webhook**: 외부에서 채널로 메시지 POST
- **Slash Commands**: `/deploy prod` → 외부 서버 호출
- **Bot 사용자 + Events API**: 이벤트 구독
- **Block Kit**: JSON으로 버튼·셀렉트·폼 등 인터랙티브 메시지 구성
- **Workflow Builder**: 노코드 자동화
- **OAuth 기반 앱 설치** 및 스코프 권한

### 3.9 관리 / 보안
- 역할: Owner / Admin / Member / Guest(단일·다중 채널)
- 초대 링크, 이메일 도메인 기반 자동 가입
- SSO(SAML), 2FA, 감사 로그, 데이터 보관 정책, eDiscovery (엔터프라이즈)

---

## 4. UX 디테일 (따라 할 만한 패턴)

| 패턴 | 설명 |
|---|---|
| 메시지 그룹핑 | 같은 사용자가 수 분 내 연속 전송 시 아바타·이름 생략 |
| 날짜 구분선 | "오늘", "어제", "12월 5일 목요일" sticky 헤더 |
| "새 메시지" 구분선 | 마지막으로 읽은 위치에 빨간 선 표시 |
| 호버 액션바 | 메시지 hover 시 리액션 / 스레드 답장 / 공유 / 더보기 툴바 |
| 낙관적 업데이트 | 전송 즉시 화면에 표시, 실패 시 재시도 버튼 |
| 무한 스크롤 | 위로 스크롤 시 과거 메시지 로드, 스크롤 위치 유지 |
| 빠른 전환기 | `Ctrl/Cmd + K` 로 채널·DM 퍼지 검색 이동 |
| 키보드 우선 | `↑` 마지막 메시지 편집, `Esc` 읽음 처리, `Alt+↑/↓` 채널 이동 |
| 자동완성 | `@` 사용자, `#` 채널, `:` 이모지, `/` 명령어 팝업 |
| 빈 상태(Empty State) | 새 채널에 "이 채널의 시작입니다" + 멤버 추가 CTA |
| 온보딩 | 워크스페이스 생성 → 첫 채널 → 팀원 초대 3단계 |

### 주요 단축키 (참고)
| 단축키 | 동작 |
|---|---|
| `Ctrl/Cmd + K` | 빠른 전환 |
| `Ctrl/Cmd + Shift + A` | 안 읽은 메시지 전체 |
| `Ctrl/Cmd + Shift + K` | DM 목록 |
| `Ctrl/Cmd + /` | 단축키 목록 |
| `Shift + Enter` | 줄바꿈 |
| `↑` (빈 입력창) | 마지막 메시지 편집 |

---

## 5. 기술 아키텍처 분석 (공개 자료 기반 추정 포함)

### 5.1 Slack의 구조 요약
- **클라이언트**: React 기반 웹앱 + Electron 데스크톱, 네이티브 모바일
- **백엔드**: PHP/Hack(웹앱 계층) → 점진적으로 Java/Go 서비스 분리
- **DB**: MySQL을 **Vitess**로 샤딩 (워크스페이스/채널 단위 샤딩)
- **실시간**: WebSocket 게이트웨이(Gateway Server) + 채널 단위 메시지 팬아웃(Channel Server)
- **캐시**: Memcached, 에지 캐시(Flannel – 클라이언트 부트 데이터 지연 로딩)
- **검색**: Solr/Lucene 계열 검색 인프라
- **큐/비동기**: Kafka, 자체 Job Queue

### 5.2 실시간 메시지 흐름 (일반화된 모델)
```
Client ──(HTTP POST /messages)──▶ API Server ──▶ DB 저장 (message_id, ts 발급)
                                       │
                                       ▼
                                 Pub/Sub (Redis/Kafka)
                                       │  channel_id 기준 팬아웃
                                       ▼
                         WebSocket Gateway (구독 중인 연결들)
                                       │
                                       ▼
                               각 클라이언트에 이벤트 push
```
- 전송은 HTTP, 수신은 WebSocket → 재시도/멱등성 처리가 쉬움 (`client_msg_id`로 중복 방지)
- 재접속 시 마지막 수신 이벤트 이후 **델타 동기화**

### 5.3 세아위브 추천 기술 스택 (MVP)
| 레이어 | 추천 | 대안 |
|---|---|---|
| Frontend | React + TypeScript + Vite, TanStack Query, Zustand | Next.js |
| UI | Tailwind CSS + Radix UI | shadcn/ui |
| 에디터 | Tiptap 또는 Lexical | Slate |
| Backend | Node.js (NestJS 또는 Fastify) + TypeScript | Go, Spring |
| 실시간 | WebSocket (Socket.IO 또는 ws) + Redis Pub/Sub | Centrifugo |
| DB | PostgreSQL | MySQL |
| 검색 | PostgreSQL FTS (MVP) → Meilisearch / OpenSearch | Typesense |
| 파일 | S3 호환 스토리지 (로컬은 SeaweedFS) + Presigned URL | |
| 인증 | JWT(Access) + Refresh Token, OIDC(Microsoft Entra ID) | Lucia, Auth.js |
| 인프라 | Docker Compose (개발) | k8s (확장 시) |

### 5.4 핵심 데이터 모델 (초안)
```
users            (id, email, name, display_name, avatar_url, status_text, status_emoji, timezone)
workspaces       (id, name, slug, icon_url, created_by)
workspace_members(workspace_id, user_id, role[owner|admin|member|guest], joined_at)
channels         (id, workspace_id, name, topic, purpose, type[public|private|dm|group_dm], is_archived)
channel_members  (channel_id, user_id, last_read_message_id, notification_pref, joined_at)
messages         (id, channel_id, user_id, parent_id NULL=root, content, content_json,
                  reply_count, last_reply_at, edited_at, deleted_at, created_at)
reactions        (message_id, user_id, emoji, created_at)  PK(message_id,user_id,emoji)
attachments      (id, message_id, file_key, name, mime, size, width, height)
mentions         (message_id, user_id | type[channel|here])
pins             (channel_id, message_id, pinned_by)
```
- 안 읽음 카운트 = `channel_members.last_read_message_id` 이후 메시지 수
- 스레드는 `parent_id` 자기참조, 루트 메시지에 `reply_count` 비정규화

---

## 6. 경쟁 제품 비교

| 항목 | Slack | MS Teams | Discord | Mattermost | Rocket.Chat | Zulip |
|---|---|---|---|---|---|---|
| 타깃 | 업무 전반 | MS 365 기업 | 커뮤니티/게이머 | 개발·보안 조직 | 셀프호스팅 기업 | 오픈소스·학계 |
| 대화 구조 | 채널 + 스레드 | 팀 > 채널 > 게시물 | 서버 > 채널 | Slack과 유사 | Slack과 유사 | 스트림 > **토픽** |
| 스레드 UX | 우측 패널 | 게시물 댓글형 | 스레드 채널 | 우측 패널 | 우측 패널 | 토픽이 1급 개념 |
| 음성/영상 | Huddle (가벼움) | 강력(회의 중심) | 상시 음성채널 | 플러그인 | 내장 | 외부 연동 |
| 통합 생태계 | 매우 풍부 | MS 생태계 | 봇 중심 | 웹훅·플러그인 | 마켓플레이스 | 웹훅·봇 |
| 셀프호스팅 | ✕ | ✕ | ✕ | ◯ | ◯ | ◯ |
| 오픈소스 | ✕ | ✕ | ✕ | ◯ (Go/React) | ◯ (Meteor) | ◯ (Python/Django) |
| 강점 | UX·통합·검색 | Office 연동 | 음성·커뮤니티 | 보안·컴플라이언스 | 커스터마이징 | 비동기 대화 정리 |
| 약점 | 가격, 무료 제한 | 무겁고 복잡 | 업무용 기능 부족 | UX 투박 | 성능·안정성 | 학습곡선 |

**참고할 오픈소스 구현**: Mattermost(구조·데이터모델), Zulip(읽음 처리·토픽 모델), Rocket.Chat(실시간 구조)

### 6.1 차별화 기회 (세아위브)
- Slack 무료 플랜의 **메시지 기록 제한**에 대한 불만 → 기록 무제한/셀프호스팅
- 한국어 환경 최적화 (IME 입력 중 Enter 처리, 한글 검색 형태소 분석)
- 가벼운 성능 (Electron 메모리 사용량 불만)
- AI 요약(안 읽은 채널 요약, 스레드 요약) 기본 탑재

---

## 7. MVP 범위 제안

> ✅ 범위 확정본은 [02-mvp-scope.md](./02-mvp-scope.md) 참고. 아래는 초안이다.

### Phase 1 – MVP (핵심 메시징)
- [ ] 회원가입 / 로그인 (이메일 + 비밀번호)
- [ ] 워크스페이스 생성 / 초대 링크
- [ ] 공개·비공개 채널 생성 / 참여 / 나가기
- [ ] 1:1 DM
- [ ] 실시간 메시지 송수신 (WebSocket)
- [ ] 메시지 편집 / 삭제
- [ ] 기본 서식 (굵게, 기울임, 코드, 링크)
- [ ] 스레드 답글 (우측 패널)
- [ ] 이모지 리액션
- [ ] 안 읽음 표시 / 뱃지
- [ ] 멘션 (@user) + 알림
- [ ] 프레즌스 (온라인/오프라인), 입력 중 표시
- [ ] 무한 스크롤 히스토리

### Phase 2 – 협업 강화
- [ ] 파일·이미지 업로드 및 미리보기
- [ ] 메시지 검색 (수식어 지원)
- [ ] 그룹 DM, @channel/@here
- [ ] 상태 메시지, 프로필 편집
- [ ] 채널 고정 메시지, 나중에 보기
- [ ] 링크 미리보기
- [ ] 브라우저 푸시 알림, 알림 설정
- [ ] `Ctrl+K` 빠른 전환, 키보드 단축키
- [ ] 사이드바 섹션 커스터마이징

### Phase 3 – 확장
- [ ] Incoming Webhook / Bot API / Slash Command
- [ ] 음성 허들 (WebRTC)
- [ ] 관리자 콘솔 (역할, 멤버 관리)
- [ ] 게스트 계정
- [ ] AI 요약
- [ ] 모바일 앱 / 데스크톱 앱

---

## 8. 리스크 & 고려사항
| 리스크 | 대응 |
|---|---|
| 메시지 순서 / 중복 | 서버 발급 단조 증가 ID(ULID/Snowflake) + `client_msg_id` 멱등 처리 |
| WebSocket 재연결 시 유실 | 마지막 이벤트 ID 기반 델타 동기화 API |
| 대규모 채널 팬아웃 | Redis Pub/Sub → 규모 커지면 채널 서버 분리 |
| 안 읽음 카운트 비용 | 채널별 카운터 캐시, 일정 수 이상은 "99+" |
| 한글 IME | `compositionstart/end` 처리로 조합 중 Enter 전송 방지 |
| 브랜드/저작권 | Slack 이름·로고·색상·일러스트 미사용, 자체 디자인 시스템 구축 |

---

## 9. 다음 단계
1. ~~`02-mvp-scope.md` – MVP 범위 확정~~ ✅
2. ~~`03-requirements.md` – 기능 요구사항 명세 (유저 스토리)~~ ✅
3. ~~`04-architecture.md` – 시스템 아키텍처 및 API 설계~~ ✅
4. ~~`05-erd.md` – 상세 ERD~~ ✅
5. ~~`06-design-system.md` – 자체 브랜드·UI 컴포넌트 정의~~ ✅
6. ~~`07-folder-structure.md` – 폴더 구조, CLAUDE.md, 스킬, 서브에이전트~~ ✅
