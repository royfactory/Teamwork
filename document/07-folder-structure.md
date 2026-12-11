# 폴더 구조 및 개발 작업 환경

> 기준 문서: [04-architecture.md](./04-architecture.md) §4 (이 문서가 §4를 상세화한다)
> 작성일: 2026-12-08 · 갱신: 2026-12-09 (M4 점검, `apps/desktop` 실제 구조, ADM 점검, UX 단계 점검, 11주차 안정화 점검) · 상태: **확정 (v1.6)**

---

## 1. 전체 구조

저장소 루트는 `/workshop/teamwork`이다. 저장소 이름과 루트 `package.json`의 name은 `sae-a-weave`로 한다.

```
sae-a-weave/
├── CLAUDE.md                    # 프로젝트 전체 규칙 (Claude Code가 항상 읽음)
├── .claude/
│   ├── skills/                  # 반복 작업 절차 (§4)
│   └── agents/                  # 역할별 서브에이전트 (§5)
├── .github/workflows/ci.yml     # lint · format · typecheck · test · build + pg_bigm 이미지 검사
├── .gitattributes               # 줄바꿈 LF 고정 (*.bat만 CRLF). Windows에서 받아도 Prettier·Docker 빌드가 깨지지 않게
├── run.bat                      # Windows 로컬 실행: 설치 점검 → install → infra → migrate·seed → dev (tools/run-local.mjs)
├── document/                    # 설계 문서 00~09 (진실의 원천, 09 = 운영), pdf/ = 읽는 판
│   └── CLAUDE.md
│
├── apps/
│   ├── web/                     # React SPA — 웹과 데스크톱이 같이 쓰는 UI
│   │   ├── CLAUDE.md
│   │   ├── scripts/             # serve-proxied.mjs(하위 경로 프록시 :5180), s3-proxy.mjs(스토리지 중계),
│   │   │                        # security-headers.mjs(ADM-04 보안 헤더: 환경 → 옵션, --nginx/--json 출력)
│   │   ├── deploy/              # 운영 정적 호스팅 예시: nginx-security-headers.conf.example (생성 결과, 손으로 고치지 않음)
│   │   ├── public/fonts/        # Pretendard Variable 다이나믹 서브셋 직접 호스팅(pretendard/, OFL). JetBrains Mono·D2Coding은 아직 없음
│   │   └── src/
│   │       ├── app/             # 라우팅, 앱 셸 레이아웃(레일/사이드바/본문/우측 패널)
│   │       ├── features/        # 기능 단위 폴더: auth, shell, sidebar, channel(메시지 목록·작성기), thread,
│   │       │                    # files, search, activity, notifications, presence, quick-switcher, dialogs,
│   │       │                    # settings, invites, unsubscribe, admin(관리 화면: 멤버·설정 탭, 소유권 이전)
│   │       ├── lib/             # 순수 함수 도우미 (시간, 알림, 서명 URL 캐시 등),
│   │       │                    # languageSync.ts(UX-07 서버 locale → 화면 언어·셸 메뉴)
│   │       ├── realtime/        # WS 클라이언트, 재연결, 커서, 이벤트 → 스토어 반영
│   │       ├── stores/          # Zustand 스토어
│   │       ├── api/             # fetch 래퍼, TanStack Query 훅
│   │       ├── platform/        # web / desktop 분기 (알림, 뱃지, 딥링크)
│   │       └── i18n/            # index.ts(언어 결정·복수형), locales/ko.json(기본)·en.json,
│   │                            # locales.test.ts(키·자리표시자·복수형 일치)
│   │
│   ├── desktop/                 # Electron 셸 — 호스팅된 웹 앱을 로드 (ADR-05, 04 §3.2)
│   │   ├── CLAUDE.md
│   │   ├── electron-builder.yml # 설치 파일 설정: 앱 ID, saeaweave 스킴, electronFuses, 서명·업데이트 검증
│   │   ├── build/               # icon.png·icons/*.png(임시 심볼, 06 §6), entitlements.mac.plist
│   │   ├── scripts/             # build.mjs(main·preload 묶기, 아이콘), package.mjs, packaging-env.mjs(배포 전 검사)
│   │   ├── e2e/                 # Playwright Electron: desktop.spec.ts(가짜 웹), real-web.spec.ts(실제 개발 웹)
│   │   └── src/
│   │       ├── main/            # main.ts + 역할별 파일: config, navigation·contents-guard·permissions·devices(보안),
│   │       │                    # ipc-guard, window-state, settings, badge, icons, lifecycle(딥링크·업데이트 주기),
│   │       │                    # menu, updater, i18n. 단위 테스트(*.test.ts)는 소스 옆
│   │       └── preload/         # preload.ts: window.weaveDesktop 브리지
│   │
│   └── server/                  # NestJS — 하나의 코드베이스, 역할 3개 (--role=api|gateway|worker)
│       ├── CLAUDE.md
│       ├── scripts/dev.mjs      # 개발 모드: tsc --watch + 역할 3개 node --watch
│       ├── src/
│       │   ├── main.ts          # 역할 분기, SIGTERM·SIGINT graceful shutdown 한 곳 (09 §3.2)
│       │   ├── config.ts        # 환경변수 검증 (Zod). process.env는 여기서만 읽는다. 운영 기동 거부 productionIssues (09 §2)
│       │   ├── app.module.ts    # Nest 루트 모듈 (api 역할)
│       │   ├── roles/           # api.ts, gateway.ts, worker.ts — 역할별 시작 코드
│       │   ├── modules/         # 도메인 모듈: auth, users, workspaces, invites, channels, messages, threads,
│       │   │                    # reactions, files, search, notifications, activity, drafts, sync(RT-03 REST 폴백),
│       │   │                    # health(liveness·readiness health.ts, Prometheus metrics.controller.ts)
│       │   │                    # (ADM 관리 API는 workspaces/ 안: workspace-admin.controller·service, workspace.repo,
│       │   │                    #  감사 로그 audit.repo.ts recordAudit, 09 §4.4)
│       │   ├── realtime/
│       │   │   ├── publisher/   # 커밋 후 Redis PUBLISH, events 기록 헬퍼
│       │   │   ├── gateway/     # WebSocket 서버, 구독 필터, 구멍 보충, heartbeat, 알림 한 곳 전달
│       │   │   ├── replay/      # 재전송 규칙(범위·권한 필터·resync): gateway와 GET /sync 공통 (04 §7.5)
│       │   │   └── presence/    # 프레즌스 계산 (04 §8.6)
│       │   ├── jobs/            # jobs 아웃박스 처리기(runner.ts, 레인별 동시 실행, 외부 처리기 임대), 알림·메일·파일 처리, cron(`cron.ts`), 보관 기간 정리(`retention.ts`, 05 §3.9)
│       │   └── common/
│       │       ├── permission/  # 권한 정책 테이블 + can() (03 §12)
│       │       ├── auth/        # 인증 가드, 워크스페이스 멤버십 확인
│       │       ├── errors/      # 에러 → { error: { code } } 변환
│       │       ├── db/          # 트랜잭션 도우미
│       │       ├── defaults/    # provisional.ts: 사람이 확정하지 않은 결정의 잠정 기본값 한 곳 (08 §2)
│       │       ├── security/    # csrf.ts: 쿠키 경로(/auth/login·refresh) Origin 검사 (ADM-04)
│       │       ├── validation/  # Zod 파이프
│       │       ├── infra/       # DB·Redis 연결(connections), 로거(logger, 값 가림), DI 토큰, Provider 생성
│       │       │                # request-context.ts(요청 문맥 requestId·userId·workspaceId), lifecycle.ts(draining 상태),
│       │       │                # ops-http.ts(Gateway·Worker의 /health·/health/ready·/metrics)
│       │       ├── metrics/     # metrics.ts: Prometheus 카운터·게이지·히스토그램 직접 구현, 토큰 검사 (09 §5)
│       │       └── rate-limit/
│       └── test/
│           ├── integration/     # Testcontainers (PG, Redis, SeaweedFS). 마일스톤별 m1~m4, adm, *-qa, *-security,
│           │                    # adm03-all-routes(모든 REST 경로 열거), ch06-readonly, noti05-dnd, ux07-locale,
│           │                    # ops(종료·헬스·로그·감사·메트릭), rt-chaos(재연결·유실 카오스 11개), noti04-external-lease
│           └── realtime/        # 다중 클라이언트, 재연결, 구멍 보충, adm03-event-audience(모든 이벤트 audience),
│                                # rt02-sequencer-start, rt02-gap-too-large, rt03-cursor-ahead
│                                # (권한 정책 테스트는 소스 옆 common/permission/policy.test.ts)
│
├── packages/
│   ├── shared/                  # 프론트·서버 공용. 다른 패키지에 의존하지 않는다
│   │   └── src/
│   │       ├── schemas/         # Zod 요청·응답 스키마 (API 계약)
│   │       ├── events/          # 실시간 이벤트 타입과 페이로드 스키마 (04 §7.3)
│   │       ├── errors/          # 에러 코드 상수
│   │       ├── search-query/    # 검색 수식어 파서 (SRCH-02)
│   │       ├── desktop/         # 데스크톱 브리지 타입(bridge.ts)과 IPC 인자 Zod 스키마(ipc.ts)
│   │       ├── security/        # headers.ts: 웹 문서 보안 헤더 정책 webSecurityHeaders() (ADM-04, 04 §6.1)
│   │       ├── channel/         # 채널 이름 정규화 (CH-01, 웹·서버 공용)
│   │       └── constants/       # 길이 제한, 기본값 (40,000자, 100MB 등)
│   ├── db/                      # Drizzle 스키마, SQL 마이그레이션, 시드 (05 문서)
│   │   ├── src/schema/          # 도메인별 테이블
│   │   ├── src/seed/            # 결정적 개발 시드
│   │   ├── src/cli/             # migrate, seed CLI
│   │   ├── src/testing/         # Testcontainers 헬퍼
│   │   └── migrations/          # 0000 확장 → 0001 Drizzle 생성 → 0002 직접 SQL … 0016 감사 로그 … 0017 보관 정리 인덱스 (18개, 05 §6)
│   ├── providers/               # Storage/Mail/Push/Search(postgres) 구현됨. Auth(Entra 연결 때)는 아직 빈 폴더 (04 §9)
│   ├── editor/                  # Tiptap 확장 + 메시지 렌더러 (렌더러는 여기에만 둔다)
│   │   └── src/{extensions,renderer}
│   ├── ui/                      # 디자인 시스템 컴포넌트 (06 문서)
│   │   ├── assets/brand/        # 회사 로고 SVG 원본 (브랜드 담당 부서에서 받을 것)
│   │   └── src/{primitives,messenger,hooks}
│   │                            # hooks/useModalLayer.ts: 오버레이 inert·포커스 가두기·복귀(UX-04),
│   │                            # 같은 파일에 useMediaQuery·NARROW_QUERY
│   └── config/                  # 공용 설정
│       ├── tokens/              # 디자인 토큰 JSON + 빌드 + 대비 검사 (06 §7)
│       ├── eslint/
│       ├── tsconfig/
│       └── tailwind/
│
├── infra/
│   ├── CLAUDE.md
│   ├── docker-compose.yml       # postgres, redis, storage(SeaweedFS), mailpit, mock-oauth
│   ├── postgres/                # PostgreSQL 17 + pg_bigm Dockerfile, initdb/
│   └── storage/s3.json          # SeaweedFS 개발용 S3 계정
│
├── tools/
│   ├── docs-pdf/                # 설계서 PDF 빌드 (markdown-it + Mermaid + Playwright, Pretendard)
│   └── run-local.mjs            # run.bat 도우미: Node·pnpm 버전, .env, 포트 점검(preflight), 기동 후 브라우저 열기(wait-open)
└── tests/
    ├── e2e/                     # Playwright (브라우저 2개 동시). specs/m1~m4-*.spec.ts, specs/adm-*.spec.ts(+ 도우미 adm.ts),
    │                            # specs/ux-04-responsive·ux-07-language·ux-a11y(axe-core), specs/perf/(WEAVE_E2E_PERF=1).
    │                            # 여러 에이전트가 동시에 돌릴 때는 각자 --output 폴더를 쓴다(tests/CLAUDE.md)
    └── load/                    # k6 부하·카오스 (README.md에 절차·결과). instance.sh(분리된 부하 인스턴스 4100·4101),
                                 # ws-fanout.js·ws-ramp.js, lib/weave.js, prep/(사용자 2,000명·로그인), run.sh,
                                 # sample-procs.mjs·sample-pg.sh(CPU·잠금 대기 샘플), chaos/(run-case.sh, chaos-client.mjs)
```

> 04 §4에 있던 `apps/mock-services/`는 만들지 않는다. Mock OAuth는 `infra/docker-compose.yml`의 컨테이너로 대신한다.

---

## 2. 의존성 방향

```
apps/web ─────┬──▶ packages/ui ──▶ packages/config(tokens)
              ├──▶ packages/editor ──┐
              └──▶ packages/shared ◀─┤
apps/desktop ────▶ packages/shared   │   (브리지 타입·IPC 스키마만)
apps/server ──┬──▶ packages/shared ◀─┘
              ├──▶ packages/db
              ├──▶ packages/providers ──▶ packages/shared
              └──▶ packages/editor    (이메일 미리보기 렌더링)
```

| 규칙 | 이유 |
|---|---|
| `apps/*`는 다른 `apps/*`를 import하지 않는다 | 배포 단위를 분리한다 |
| `packages/shared`는 어떤 내부 패키지에도 의존하지 않는다 | 계약(스키마, 이벤트)이 가장 아래 계층에 있어야 한다 |
| `packages/ui`는 `apps/web`의 스토어나 API를 모른다 | 컴포넌트는 props로만 데이터를 받는다 |
| `packages/db`는 서버에서만 쓴다 | 웹 번들에 DB 코드가 들어가지 않게 한다 |
| 비즈니스 로직은 `packages/providers`의 구현체를 직접 import하지 않는다 | 인터페이스만 쓰고, 구현체는 환경변수로 고른다 (02 §5) |

ESLint `import/no-restricted-paths`로 위 규칙을 강제한다(2주차 세팅).

---

## 3. 이름 규칙

| 대상 | 규칙 | 예 |
|---|---|---|
| 패키지 이름 | `@weave/<폴더명>` | `@weave/shared`, `@weave/ui` |
| 폴더, 파일 | `kebab-case` | `message-list/`, `use-unread.ts` |
| React 컴포넌트 파일 | `PascalCase.tsx` | `MessageItem.tsx` |
| 서버 모듈 | `modules/<도메인>/<도메인>.{module,controller,service,repository}.ts` | `modules/messages/messages.service.ts` |
| 이벤트 타입 | `도메인.과거형동사` | `message.created`, `reaction.added` |
| 에러 코드 | `UPPER_SNAKE` | `CHANNEL_NOT_FOUND` |
| DB | `snake_case`, 테이블은 복수형 | 05 §1 |
| 테스트 | 소스 옆 `*.test.ts`, 통합 테스트는 `test/` 아래 | |
| 테스트 이름 | 요구사항 ID로 시작 | `it('MSG-01 같은 clientMsgId 재전송은 기존 메시지를 반환한다')` |
| 커밋, PR 제목 | 요구사항 ID를 붙인다 | `feat(messages): MSG-05 메시지 편집` |

---

## 4. Claude Code 스킬 (`.claude/skills/`)

| 스킬 | 언제 쓰나 |
|---|---|
| `implement-requirement` | 요구사항 ID(예: `MSG-03`)를 받아 문서 확인 → 계층별 구현 → 인수 조건별 테스트 → 03 체크박스 갱신까지 한 번에 진행 |
| `add-api-endpoint` | REST 엔드포인트 추가: Zod 스키마 → 컨트롤러·서비스 → 권한 → 이벤트 → 테스트 |
| `add-realtime-event` | 실시간 이벤트 타입 추가: 카탈로그 → audience → 발행 → Gateway 필터 → 클라이언트 반영 → 재연결 복구 |
| `db-migration` | 테이블·컬럼·인덱스 변경: Drizzle 스키마 + SQL 마이그레이션 + 05 문서 갱신 |
| `ui-component` | `packages/ui` 컴포넌트 추가: 시맨틱 토큰, 상태, 다크 테마, 접근성, 대비 검사 |
| `dev-env` | 로컬 개발 환경 기동, 시드, 동작 확인 |
| `doc-sync` | 설계가 바뀌었을 때 01~07 문서의 관련 부분을 모두 찾아 함께 고치기 |
| `doc-audit` | 단계가 끝날 때 문서 전체를 코드와 대조해 정리, `00-overview` 변경 이력 갱신 |
| `doc-pdf` | 설계서를 사람이 읽는 PDF 한 권으로 만들기 (`pnpm docs:pdf`) |

## 5. Claude Code 서브에이전트 (`.claude/agents/`)

| 에이전트 | 역할 | 쓰기 권한 |
|---|---|---|
| `backend-engineer` | `apps/server`, `packages/{db,providers,shared}` 구현 | ✅ |
| `frontend-engineer` | `apps/web`, `packages/{ui,editor}` 구현 | ✅ |
| `desktop-engineer` | `apps/desktop` 구현, 브리지, 패키징 | ✅ |
| `qa-engineer` | 인수 조건 → 테스트 작성, 실시간·E2E 시나리오 검증 | ✅ (테스트 파일만) |
| `security-reviewer` | 권한(ADM-03), XSS, 파일, 세션, Rate limit 검토 | ❌ 읽기 전용 |
| `design-reviewer` | 토큰 사용, 대비, 접근성, 06 문서 준수 검토 | ❌ 읽기 전용 |
| `doc-steward` | 설계서 점검·정리, 변경 이력, PDF 발행 | ✅ (`document/`, `CLAUDE.md`만) |
