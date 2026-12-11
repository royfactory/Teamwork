# 세아위브 (Sae-A Weave)

세아상역 **사내 전용** 팀 메신저. Slack 스타일(채널, DM, 스레드, 검색, 알림)이고 웹과 데스크톱(Electron)을 지원한다. 12주 MVP를 목표로 한다.

## 설계 문서 (진실의 원천)

코드를 쓰기 전에 관련 문서를 먼저 읽는다. 코드와 문서가 다르면 **문서가 기준**이다. 설계를 바꿔야 한다면 `doc-sync` 스킬로 문서를 먼저 고친다.

| 문서 | 언제 읽나 |
|---|---|
| `document/02-mvp-scope.md` | 이 기능이 MVP 범위에 드는지, 외부 연결 가정(§5) |
| `document/03-requirements.md` | **구현할 때 항상.** 요구사항 ID, 인수 조건, 권한 매트릭스(§12), 실시간 규칙(§13) |
| `document/04-architecture.md` | API 경로(§6), WS 프로토콜과 이벤트 카탈로그(§7), 처리 흐름(§8), Provider(§9) |
| `document/05-erd.md` | 테이블, 인덱스, 주요 쿼리(§4), Redis 키(§5) |
| `document/06-design-system.md` | 색, 글꼴, 컴포넌트 규격, 로고 규정, 제품 이름 |
| `document/07-folder-structure.md` | 폴더 구조, 의존성 방향, 이름 규칙 |
| `document/08-human-actions.md` | 사람이 결정·준비할 일과 잠정 기본값 |
| `document/09-operations.md` | 배포·헬스·로그·지표·백업·장애 대응, 베타 체크리스트 |

## 저장소 구조

```
apps/web        React SPA (웹과 데스크톱 공용 UI)
apps/desktop    Electron 셸 (호스팅된 웹 앱을 로드)
apps/server     NestJS, --role=api|gateway|worker
packages/shared Zod 스키마, 이벤트 타입, 에러 코드 (계약 계층, 다른 패키지에 의존하지 않음)
packages/db     Drizzle 스키마, SQL 마이그레이션, 시드
packages/providers  Storage/Mail/Auth/Search/Push 어댑터
packages/editor Tiptap 확장 + 유일한 메시지 렌더러
packages/ui     디자인 시스템 컴포넌트
packages/config 토큰, eslint, tsconfig, tailwind
infra           docker-compose (개발용 로컬 대체재)
tests           e2e (Playwright), load (k6)
```
각 폴더의 `CLAUDE.md`에 그 영역의 세부 규칙이 있다.

## 명령어

```bash
corepack enable        # pnpm 12.26.0 (package.json packageManager)
cp .env.example .env   # 처음 한 번
pnpm install
pnpm infra:up          # postgres(+pg_bigm), redis, storage(SeaweedFS S3), mailpit, mock-oauth
pnpm db:migrate && pnpm db:seed   # 시드 계정 alice@sae-a.test ~ / weave-dev-1234
pnpm dev               # web :5173, api :4000, gateway :4001, worker
pnpm check             # lint + format:check + typecheck + test (커밋 전에)
pnpm test:integration  # Docker 필요 (Testcontainers)
pnpm build
pnpm infra:down        # infra:reset 은 로컬 데이터 삭제 (먼저 사용자에게 확인)
```
- **Windows**: 저장소 루트에서 `run.bat` 한 번으로 위 과정을 모두 실행한다(Node·pnpm·Docker·포트 점검 포함). `run.bat check`(점검만), `run.bat reseed`, `run.bat stop`. 패키지 스크립트는 `shellEmulator: true`(pnpm-workspace.yaml)라 `FOO=bar cmd` 문법이 Windows에서도 동작한다. 자식 프로세스로 `pnpm`을 spawn하지 않는다(Windows에서는 `pnpm.cmd`라 shell 없이 실패)
- 특정 패키지만: `pnpm --filter @weave/server test`
- DB: `pnpm db:generate --name=<설명>`(스키마 → 마이그레이션), `pnpm db:seed --reset`(다시 채우기), `pnpm db:seed:load`(메시지 100만 건, 약 5분)
- E2E: 개발 서버를 띄운 상태(`pnpm db:seed --reset && pnpm dev`)에서 `pnpm --filter @weave/e2e test:e2e` (Playwright, 처음 한 번 `pnpm --filter @weave/e2e exec playwright install chromium`). CI에는 아직 넣지 않았다
- 헬스체크: `curl localhost:4000/api/v1/health`
- **워크숍 VM을 브라우저 프록시(CloudFront `/code/ports/<포트>/`)로 열 때**: 개발 모드(Vite)는 하위 경로에서 동작하지 않는다. `pnpm dev`를 띄운 상태에서
  `WEAVE_PUBLIC_BASE_PATH=/code/ports/5180/ pnpm --filter @weave/web build:proxied && pnpm --filter @weave/web serve:proxied` →
  `https://<cloudfront 주소>/code/ports/5180/`. `.env`의 `WEAVE_EXTRA_WEB_ORIGINS`에 그 CloudFront origin을 넣어야 WebSocket이 붙는다.
  코드를 바꾸면 `build:proxied`를 다시 실행(HMR 없음)

## 반드시 지킬 규칙

1. **권한은 서버에서, 모든 경로에서 검사한다.** REST, WS 이벤트, 검색, 파일 URL, 메시지 링크 모두 `common/permission`의 `can()`을 거친다. 권한이 없으면 `404`를 돌려준다(ADM-03).
2. **모든 테넌트 쿼리에 `workspaceId`를 넣는다.** 리포지토리 함수의 필수 인자다.
3. **쓰기는 REST, 받기는 WebSocket.** 이벤트는 DB 커밋 **후에** 발행하고, `events` 테이블에 함께 기록한다(04 §7.4).
4. **계약은 `packages/shared`에 먼저 쓴다.** API 요청·응답, 이벤트 페이로드는 Zod 스키마를 정의한 다음 양쪽에서 import한다. 타입을 손으로 중복 정의하지 않는다.
5. **외부 의존성은 Provider 인터페이스로만 접근한다.** 실제 S3, SMTP, IdP는 나중에 연결한다. 지금은 로컬 대체재를 쓴다(02 §5).
6. **UI는 시맨틱 토큰만 쓴다.** `#0077C8` 같은 hex 값이나 `blue-600` 같은 primitive 색을 컴포넌트에 직접 쓰지 않는다(06 §7).
7. **UI 문자열은 i18n 키로 관리한다.** 기본은 한국어(`ko`)다.
8. **한글 IME**: Enter 처리 전에 `event.isComposing`을 확인한다(MSG-01).
9. **메시지 렌더링은 `packages/editor/renderer`에서만 한다.** HTML 문자열을 직접 만들거나 `dangerouslySetInnerHTML`을 쓰지 않는다(MSG-02).
10. **Slack의 이름, 로고, 색, 아이콘, 일러스트를 쓰지 않는다.** 브랜드는 세아상역 CI를 따른다(06 §0).

## 작업 방식

- 기능을 구현할 때는 `implement-requirement` 스킬로 요구사항 ID 단위로 진행한다.
- 테스트 이름, 커밋, PR 제목에 요구사항 ID를 붙인다. 예: `feat(messages): MSG-05 메시지 편집`
- 영역별 서브에이전트: `backend-engineer`, `frontend-engineer`, `desktop-engineer`, `qa-engineer`
- 머지 전 검토: 권한, 파일, 인증을 건드렸으면 `security-reviewer`, UI를 건드렸으면 `design-reviewer`
- 03 문서의 인수 조건 체크박스는 해당 테스트가 통과했을 때만 `[x]`로 바꾼다.
- 단계(구현 → 검토 → QA)가 끝나면 `doc-steward`가 설계서를 점검·정리하고 PDF(`document/pdf/세아위브-설계서.pdf`, `pnpm docs:pdf`)를 만든다. 사용자는 설계서를 PDF로 읽는다. 구현 에이전트가 작업 중일 때는 실행하지 않는다.

## 용어

대화방 = 채널 + DM + 그룹 DM · 루트 메시지 / 스레드 답글 · `seq` = 대화방 안 메시지 순번 · 이벤트 `seq` = 워크스페이스별 이벤트 순번 · 읽음 위치 = `last_read_seq`
