# apps/server — NestJS (api / gateway / worker)

하나의 코드베이스를 `--role=api|gateway|worker` 세 역할로 실행한다(04 §3.1, ADR-06).

## 구조
- `src/main.ts` → `src/roles/{api,gateway,worker}.ts`: 역할별 시작 코드. 환경변수는 `src/config.ts`에서만 읽는다
- `src/common/infra/`: DB(`pg`)·Redis(`ioredis`) 연결, pino 로거(값 가림), DI 토큰, 요청 문맥(`request-context.ts`: `requestId`·`userId`·`workspaceId`), 수명 상태(`lifecycle.ts`: draining), Gateway·Worker 운영 경로(`ops-http.ts`: `/health`·`/health/ready`·`/metrics`) — 운영 규칙은 `document/09-operations.md`
- `src/common/metrics/`: Prometheus 메트릭 직접 구현과 토큰 검사(09 §5). 라벨은 경로 템플릿·묶은 값만 쓴다(ID·임의 코드로 시계열이 늘지 않게)
- `src/modules/<도메인>/`: `*.module.ts`, `*.controller.ts`(api 역할만), `*.service.ts`, `*.repo.ts`
- `src/realtime/publisher/`: 이벤트 기록과 커밋 후 발행. 도메인 서비스는 이 모듈만 통해서 이벤트를 낸다
- `src/realtime/gateway/`: `ws` 서버. 티켓 인증, 구독 필터, seq 구멍 보충, heartbeat (04 §7)
- `src/jobs/`: PostgreSQL `jobs` 아웃박스 처리기(`runner.ts`)와 작업별 핸들러(`notify`, `mail` …), cron (04 §8.5, §8.7). 바깥 네트워크로 나가는 처리기(`notify.push`)는 트랜잭션 밖에서 임대(lease) + `job-sent:{id}` 완료 표시로 최소 한 번 보낸다. 작업은 도메인 쓰기와 **같은 트랜잭션**에서 `jobs`에 넣고, Worker가 `SKIP LOCKED`로 가져가 처리·삭제·이벤트 기록을 한 트랜잭션에서 한다. BullMQ는 쓰지 않는다
- `src/common/permission/`: 권한 정책 테이블과 `can(actor, action, resource)` (03 §12, 04 §8.2)

## 규칙
- **생성자 주입은 항상 `@Inject(클래스 또는 토큰)`으로 명시한다.** Vitest는 데코레이터 메타데이터를 만들지 않아서, 생략하면 테스트에서 DI가 깨진다
- 인증: 전역 `AuthGuard`(Bearer + 폐기 세션 확인). 공개 엔드포인트는 `@Public()`. 워크스페이스 경로는 `@UseGuards(WorkspaceGuard)` + `@CurrentActor()`
- 더미 계정 로그인(`PasswordLoginService`)은 Entra ID 연결 전 임시다. 세션 발급(`SessionService.create`)은 로그인 방식과 분리되어 있어 OIDC 콜백이 그대로 쓴다
- 이벤트를 내는 쓰기는 `Publisher.run((tx, events) => …)` 안에서 하고 `events.emit()`으로 모은다. 메시지 쓰기는 `writeMessage()` 하나로만 한다
- **컨트롤러에서 권한을 검사한다**: 가드(인증 → 워크스페이스 멤버십 → `can()`)를 붙인다. 서비스는 권한 검사가 끝났다고 가정하지 말고 `actor`를 받는다.
- **리포지토리 함수는 `workspaceId`를 필수 인자로 받는다** (04 §5.5).
- **요청과 응답은 `@weave/shared/schemas`의 Zod 스키마로 검증한다.** DTO 클래스를 따로 만들지 않는다.
- **에러**: `DomainError(code)`를 던지고, 필터가 `{ error: { code, message } }`로 변환한다. 코드는 `@weave/shared/errors`에 정의한다.
- **트랜잭션 + 이벤트**: 한 트랜잭션 안에서 도메인 쓰기 → `workspace_event_counters` 증가(마지막에) → `events` INSERT 순서로 한다. PUBLISH와 작업 등록은 커밋 **후에** 한다 (05 §4.1).
- **메시지 순서**: `channels.last_seq`는 `UPDATE ... RETURNING`으로만 발급한다. 애플리케이션에서 계산하지 않는다.
- **Provider**: `@weave/providers`의 인터페이스 토큰으로 주입받는다. 구현체를 직접 import하지 않는다.
- **오래 걸리는 작업은 Worker로 넘긴다**: 알림 대상 계산, 썸네일, 이메일. API 응답 경로에 넣지 않는다(전달 지연 p95 300ms 목표).
- 로그는 pino를 쓰고 `requestId`, `userId`, `workspaceId`를 포함한다. 메시지 본문, 토큰, 비밀번호는 로그에 남기지 않는다.

## 테스트
- 단위 테스트: 소스 옆 `*.test.ts` (Vitest)
- 통합 테스트: `test/integration/`. Testcontainers로 PG(+pg_bigm), Redis, SeaweedFS를 띄운다. DB를 mock하지 않는다.
- **주의**: Vitest의 변환기는 데코레이터 메타데이터(`emitDecoratorMetadata`)를 만들지 않는다. Nest DI가 필요한 테스트는 `@Inject(TOKEN)`으로 명시적으로 주입하거나, 통합 테스트에 `unplugin-swc`를 도입한다. 로직은 Nest와 분리된 순수 함수로 두고 단위 테스트하는 것을 우선한다(예: `modules/health/health.ts`).
- 권한 테스트: 정책 조합은 소스 옆 `src/common/permission/policy.test.ts`(정책 테이블에서 생성), 모든 REST 경로는 `test/integration/adm03-all-routes.test.ts`, 모든 이벤트 audience는 `test/realtime/adm03-event-audience.test.ts`. 엔드포인트·이벤트를 추가하면 정책 테이블과 두 분류표에 넣는다(안 넣으면 실패).
- 실시간 테스트: `test/realtime/`. 재연결, PUBLISH 누락 주입, 같은 `clientMsgId`로 재전송. 프로세스 강제 종료·Redis 끊김 카오스는 `test/integration/rt-chaos.test.ts`, 운영(종료·헬스·로그·감사·메트릭)은 `test/integration/ops.test.ts`.
- 부하·실제 프로세스 카오스는 `tests/load/`(k6, `tests/load/README.md`). 개발 서버와 분리된 부하 인스턴스(`instance.sh`, 4100·4101)에서만 돌린다.
