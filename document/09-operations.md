# 운영 (배포, 헬스체크, 로그, 메트릭, 백업, 장애 대응)

> 이 장에서 알 수 있는 것: 운영 환경에서 세아위브를 어떻게 띄우고 지켜보고 복구하는지, 사내 베타 전에 사람이 확인할 것(§9 B1~B14).
> 기준 문서: [02-mvp-scope.md](./02-mvp-scope.md) §4·§5, [04-architecture.md](./04-architecture.md) §3·§7.7·§9·§11, [05-erd.md](./05-erd.md), [08-human-actions.md](./08-human-actions.md)
> 작성일: 2026-12-09 (11주차 안정화) · 갱신: 2026-12-09 (안정화 점검: §7.6 부하 측정 근거, 08 연결, C7: §5 보관 정리 메트릭·§7.4.1) · 상태: **초안 (v0.3)**
> 운영 자원(인프라, DB, 스토리지, 로그 시스템, Prometheus)은 아직 정해지지 않았다(08 §3 R6). 이 문서는 **어떤 환경이든 지켜야 할 것**과 **가정**을 나눠 적는다. 사람이 정해야 하는 항목은 🧑 표시와 08 링크를 붙인다.

---

## 1. 배포 구성

```
          ┌─────────── Reverse Proxy / LB (TLS 종료, WebSocket 업그레이드, idle timeout ≥ 120초) ───────────┐
          │  /api/*  → API(N대)          /ws → Gateway(N대, sticky 불필요)          /metrics·/health* → 외부 차단 │
          └─────────────────────────────────────────────────────────────────────────────────────────────────┘
   API  :4000 (/api/v1/health, /api/v1/health/ready, /api/v1/metrics)
   GW   :4001 (/ws, /health, /health/ready, /metrics)
   Worker :4002 (/health, /health/ready, /metrics)  ← 운영 포트만, 사용자 트래픽 없음
   PostgreSQL 17 + pg_bigm (Primary + 복제본, PITR)   Redis 7 (AOF)   S3 호환 스토리지   SMTP
```

- 이미지 1개, 역할 3개: `node dist/main.js --role=api|gateway|worker` (04 §3.1, ADR-06).
- 최소 대수(가용성 99.5%, 02 §4): API 2, Gateway 2, Worker 1~2. Worker는 `SKIP LOCKED`라 여러 대를 띄워도 같은 작업을 두 번 처리하지 않는다(외부 처리기 `notify.push`는 최소 한 번, 04 §8.5 보정).
- 배포 순서: **마이그레이션 → Worker → API → Gateway**. 마이그레이션은 이전 코드와 함께 돌아도 되게 만든다(§6.4 전진 전용). Gateway를 마지막에 돌려 재연결이 새 API로 가게 한다.
- 🧑 오케스트레이터(쿠버네티스, VM + systemd, 사내 PaaS)와 리전 — [08 §3 R6](./08-human-actions.md#3-외부-자원-요청-사내-베타-전), 04 §15 R1.

---

## 2. 환경변수

전체 목록과 개발 기본값은 `.env.example`, 검증은 `apps/server/src/config.ts`(`loadConfig`) 한 곳이다. `NODE_ENV=production`이면 아래 "운영 기동 거부"에 걸리는 값으로는 **프로세스가 시작하지 않는다**(어떤 변수가 왜 틀렸는지 출력). 04 §9는 Provider 관련 줄만 요약한다.

| 변수                                                          | 개발 기본값                    | 운영                                    | 운영 기동 거부                                                                                                   |
| ------------------------------------------------------------- | ------------------------------ | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                    | `development`                  | `production`                            | –                                                                                                                |
| `WEAVE_LOG_LEVEL`                                             | `info`                         | `info` (장애 조사 때만 `debug`)         | `debug`·`trace`면 경고 로그                                                                                      |
| `WEAVE_API_PORT` · `WEAVE_GATEWAY_PORT` · `WEAVE_WORKER_PORT` | 4000 · 4001 · 4002             | 같음. Worker 포트 `0`이면 끔            | Worker 포트를 못 열면 운영은 기동 실패(개발은 경고만)                                                            |
| `WEAVE_OPS_HOST` (Worker 운영 포트 주소) | `127.0.0.1` | 기본 `0.0.0.0` (수집기·오케스트레이터가 붙는 주소로 좁혀도 된다). API·Gateway는 사용자 포트를 그대로 쓰므로 프록시 차단(B7)이 출시 조건 | – |
| `WEAVE_WEB_ORIGIN`                                            | `http://localhost:5173`        | 웹 앱 origin (https)                    | https가 아니면                                                                                                   |
| `WEAVE_EXTRA_WEB_ORIGINS`                                     | 비움                           | **비움**                                | 값이 있으면 (CORS·CSRF·WS Origin이 넓어진다)                                                                     |
| `WEAVE_PUBLIC_API_URL`                                        | `http://localhost:4000/api/v1` | API 외부 주소 (https)                   | 없거나 https가 아니면                                                                                            |
| `WEAVE_TRUST_PROXY`                                           | `false`                        | 프록시 홉 수 또는 IP·CIDR               | `true`는 언제나 거부. 운영에서 `false`면 경고                                                                    |
| `WEAVE_COOKIE_SECURE`                                         | 개발 `false`                   | `true`(기본)                            | `false`면                                                                                                        |
| `WEAVE_JWT_SECRET`                                            | 개발용 값                      | 🧑 비밀 저장소                          | 개발용 값·`change-me` 포함                                                                                       |
| `WEAVE_AUTH_PASSWORD_LOGIN`                                   | 개발 `true`                    | 기본 `false`                            | 켜면 경고 (🧑 Entra 연결 전 베타에 켤지, [08 D-OPS-LOGIN](./08-human-actions.md#2-결정-잠정-기본값으로-진행-중)) |
| `WEAVE_DATABASE_URL` · `WEAVE_REDIS_URL`                      | 로컬 docker                    | 🧑 운영 DB·Redis                        | DB 비밀번호가 개발값(`weave`)이면                                                                                |
| `WEAVE_STORAGE_DRIVER` · `WEAVE_S3_*`                         | SeaweedFS                      | 🧑 S3 호환 스토리지                     | 개발용 키, 버킷 `weave-dev`, 브라우저용 주소(`_PUBLIC_ENDPOINT`, 없으면 `_ENDPOINT`)가 https가 아니면            |
| `WEAVE_MAIL_DRIVER` · `WEAVE_SMTP_URL` · `WEAVE_MAIL_FROM`    | Mailpit                        | 🧑 사내 SMTP                            | `memory`, Mailpit 주소, `.test` 발신 주소                                                                        |
| `WEAVE_INVITE_EMAIL_DOMAINS`                                  | `sae-a.test`                   | 사내 도메인 목록                        | 비어 있으면                                                                                                      |
| `WEAVE_PUSH_*`                                                | 개발 VAPID                     | 🧑 운영 VAPID 키                        | `memory`, 개발용 공개·개인 키, `.test` subject                                                                   |
| `WEAVE_EMAIL_UNSUBSCRIBE_SECRET`                              | 개발용 값                      | 비밀 저장소 (32자+)                     | 개발용 값·`change-me`, JWT·메트릭 토큰과 같은 값                                                                 |
| `WEAVE_SEARCH_DRIVER`                                         | `postgres`                     | `postgres`                              | –                                                                                                                |
| `WEAVE_METRICS_TOKEN`                                         | 비움(= `/metrics` 꺼짐)        | 🧑 비밀 저장소 (32자+), Prometheus에만  | `change-me` 포함. 비어 있으면 경고                                                                               |
| `WEAVE_SHUTDOWN_DRAIN_MS`                                     | 0                              | 기본 5000                               | –                                                                                                                |
| `WEAVE_SHUTDOWN_TIMEOUT_MS`                                   | 25000                          | 오케스트레이터 유예(보통 30초)보다 짧게 | –                                                                                                                |

> 📝 **보정(2026-12-09 OPS)**: 운영 기동 거부 검사를 한 함수(`productionIssues`)로 모으고 빈틈을 메웠다. 추가: `WEAVE_PUBLIC_API_URL` 필수, 스토리지 브라우저 주소 https, 개발 기본 버킷·Mailpit·`.test` 주소·DB 비밀번호, 개발 VAPID 공개 키, 비밀값 돌려쓰기, 메트릭 토큰. 이유: 기본값이 개발 주소라 운영 설정에서 빠뜨려도 조용히 localhost로 동작했다.

---

## 3. 헬스체크와 종료

### 3.1 엔드포인트

| 역할    | liveness             | readiness                  | 확인하는 것                            |
| ------- | -------------------- | -------------------------- | -------------------------------------- |
| API     | `GET /api/v1/health` | `GET /api/v1/health/ready` | postgres, redis, storage, 종료 중 아님 |
| Gateway | `GET :4001/health`   | `GET :4001/health/ready`   | postgres, redis, 종료 중 아님          |
| Worker  | `GET :4002/health`   | `GET :4002/health/ready`   | postgres, redis, storage, 종료 중 아님 |

- 응답은 `HealthResponse { status: 'ok'|'degraded', role, version, checks }`(`@weave/shared`). readiness가 하나라도 `down`이면 503. 항목마다 2초 제한. 의존성 결과는 **1초 캐시**(동시 요청도 한 번만 확인, `readinessProbe`)해서 밖에서 자주 불러도 DB·Redis·스토리지에 부하를 주지 않는다. 종료 중 여부(`accepting`)는 캐시하지 않고 매번 본다.
- Worker 운영 포트는 `WEAVE_OPS_HOST`에만 연다(개발 `127.0.0.1`). API·Gateway의 헬스·메트릭 경로는 사용자 포트에 함께 있으므로 리버스 프록시 차단(§9 B7)이 출시 조건이다.
- **liveness는 의존성을 보지 않는다**(언제나 200, `checks: {}`). DB가 내려갔을 때 모든 인스턴스를 재시작시키면 회복이 더 늦어지기 때문이다. 오케스트레이터의 재시작은 liveness에, 로드밸런서 투입·제외는 readiness에 건다.
- 스토리지 확인은 없는 키(`_health/probe`) HEAD → 404면 정상(연결·인증 확인). 버킷이 없어도 404일 수 있어 버킷 존재까지는 보장하지 않는다.
- 📝 **보정**: 예전 `/api/v1/health`는 postgres·redis를 확인하고 실패하면 503이었다. 이제 그 일은 `/health/ready`가 한다. 응답 모양은 같아서 기존 호출자(E2E `adm-04-security.spec.ts`)는 그대로 동작한다.

### 3.2 graceful shutdown (SIGTERM·SIGINT, `main.ts` 한 곳)

1. **draining**: readiness가 503(`accepting: down`)이 되고 `WEAVE_SHUTDOWN_DRAIN_MS` 동안 기다린다(로드밸런서가 이 인스턴스를 뺀다). 이때부터 API 응답에 `Connection: close`를 붙인다.
2. 역할별 정지:
   - **api**: 새 요청은 503, 처리 중인 요청은 끝까지 응답하고 닫는다(Fastify `close`). keep-alive 연결은 응답 뒤 닫는다(그러지 않으면 `keepAliveTimeout` 72초까지 기다린다).
   - **gateway**: 새 업그레이드는 503. 열린 연결은 모두 **1012 Service Restart**로 닫고 3초까지 close 응답을 기다린 뒤 남은 연결은 끊는다. 클라이언트는 커서로 다시 구독해 빠진 이벤트를 받는다(04 §7.5).
   - **worker**: 주기 작업을 멈추고, 새 작업은 가져가지 않는다. 지금 처리 중인 작업(트랜잭션)은 끝까지 해서 커밋하고 행 잠금을 돌려준다. 실행 중인 주기 작업도 끝나기를 기다린다.
3. DB·Redis 연결을 닫고 종료(0). 전체가 `WEAVE_SHUTDOWN_TIMEOUT_MS`를 넘으면 강제 종료(1) — 잡고 있던 트랜잭션은 연결이 끊기며 롤백되고, `jobs` 행은 남아 다른 Worker가 다시 가져간다. 외부 처리기(`notify.push`)는 임대 방식이라 발송 중에 죽어도 60초 뒤 다른 Worker가 다시 보낸다(04 §8.5 보정, 최소 한 번).

> 웹 클라이언트의 1012 처리는 §7.1·04 §7.7 참고(0~5초 지터 뒤 재접속, 실패 수에 세지 않음, 5초 뒤에야 배너).

---

## 4. 로그

### 4.1 형식

- pino JSON 한 줄. 공통 필드: `level`(문자열), `time`(ISO), `role`, `msg`.
- **요청 단위 문맥**: API는 요청마다 `requestId`를 정하고(**신뢰하는 프록시 뒤**(`WEAVE_TRUST_PROXY`가 `false`가 아님)에서만 프록시가 준 `X-Request-Id`가 `[A-Za-z0-9._:-]{8,64}`이면 이어 쓰고, 그 밖에는 언제나 서버가 UUID를 만든다 — 클라이언트가 로그·감사 로그의 요청 ID를 고를 수 없게. 프록시는 들어온 `X-Request-Id`를 덮어써야 한다) 응답 헤더 `x-request-id`로 돌려준다. 그 요청 동안 남는 **모든** 로그(가드·서비스·에러 필터)에 `requestId`가 붙고, 인증 뒤에는 `userId`, 워크스페이스 경로에서는 `workspaceId`가 붙는다(`AsyncLocalStorage`, `common/infra/request-context.ts`).
- 요청 로그: `incoming request`(method, 지운 URL, IP), `request completed`(status, 지운 URL, `responseTime` ms).
- 레벨은 `WEAVE_LOG_LEVEL`. 🧑 수집처(사내 로그 시스템)와 보관 기간 — [08 R8](./08-human-actions.md#3-외부-자원-요청-사내-베타-전).

### 4.2 가리는 값 (`common/infra/logger.ts`)

| 방법                                 | 대상                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 키 이름 (깊이·대소문자·`_`·`-` 무시) | `password`, `token`, `accessToken`, `refreshToken`, `ticket`, `secret`, `authorization`, `cookie`, `apiKey`, `privateKey`, `secretKey`, `accessKey`, **메시지 본문**(`contentJson`, `contentText`, `content`, `body`, `text`, `draft`), 서명 URL 필드(`uploadUrl`, `downloadUrl`, `signedUrl`, `headers`), 작업 `payload` |
| 문자열 값                            | 서명 URL의 쿼리 전체(`X-Amz-*`, `Signature=`, `sig=`, `Expires=`, `token=`), `Bearer …`, 쿼리 `ticket`·`token`, 경로 `/invites/{token}`                                                                                                                                                                                   |
| 에러                                 | `Error`는 직렬화한 뒤 메시지·스택에 위 규칙. Drizzle 쿼리 오류는 SQL·params를 버리고 pg 코드만(`loggableError`)                                                                                                                                                                                                           |

- 로그를 남기는 쪽에서 조심하는 것이 먼저이고, 위는 놓쳤을 때의 안전망이다. 통합 테스트 `ops.test.ts` "OPS-LOG …"가 로그인 비밀번호·Access 토큰·WS 티켓·메시지 본문·서명 URL이 로그에 없는지 본다.

### 4.3 레벨 기준

`error` 사람이 봐야 함(처리되지 않은 오류, 작업 포기) · `warn` 스스로 회복(재발행, 의존성 일시 실패) · `info` 요청·기동·종료 · `debug` 조사용.

### 4.4 관리 감사 로그 (`audit_logs`)

- **결정(2026-12-09 OPS)**: `events` 테이블이 아니라 **별도 테이블 `audit_logs`**에 남긴다. 이유: `events`는 실시간 전달용이라 48시간 뒤 파티션째 지워지고(05 §3.7), 받는 사람 범위(audience)로 걸러지는 구조라 "누가 무엇을 바꿨나"를 오래 남기기에 맞지 않는다. 감사 기록은 조치와 **같은 트랜잭션**에서 넣어(조치가 롤백되면 기록도 없다) 빠지지 않게 한다.
- 남기는 조치: `member.role_changed`(before/after 역할), `member.deactivated`, `member.reactivated`, `workspace.ownership_transferred`(from/to), `workspace.slug_changed`(before/after), `workspace.settings_changed`(바뀐 키만 before/after). 권한이 없어 거절된 시도와 값이 그대로인 요청은 남기지 않는다(거절은 요청 로그에 403으로 남는다).
- 함께 남기는 값: `actor_id`, `target_user_id`, `request_id`, `ip`, `created_at`. 비밀번호(소유권 이전 재확인)·토큰·메시지 본문은 넣지 않는다.
- 추가만 한다: `UPDATE`·`DELETE`(행 트리거, 0015)와 `TRUNCATE`(문장 트리거, 0016 — 다른 테이블의 `TRUNCATE … CASCADE`로 함께 잘릴 때도)를 막는다. 예외는 같은 트랜잭션에서 `set_config('weave.allow_audit_truncate', 'on', true)`를 켠 개발 DB 초기화(`resetData`)뿐이다. FK는 모두 `NO ACTION`이라 사용자·워크스페이스 삭제로 감사 행이 지워지지 않는다(삭제가 실패한다).
- **🧑 운영 역할 분리(인프라 단계, 필수)**: 트리거는 테이블 소유자가 `ALTER TABLE … DISABLE TRIGGER`로 끌 수 있고, 위 예외 설정도 누구나 켤 수 있다. 그래서 운영 DB는 **마이그레이션 역할(테이블 소유자)**과 **앱 역할**을 나누고, 앱 역할에는 `audit_logs`에 `INSERT`·`SELECT`만 준다(`UPDATE`·`DELETE`·`TRUNCATE`·소유권 없음). 앱의 `WEAVE_DATABASE_URL`은 앱 역할, `pnpm db:migrate`는 마이그레이션 역할로 실행한다 — [08 D-DBROLE](./08-human-actions.md#2-결정-잠정-기본값으로-진행-중). 예:
  ```sql
  REVOKE ALL ON audit_logs FROM weave_app;
  GRANT SELECT, INSERT ON audit_logs TO weave_app;
  ```
- 보관은 무기한(🧑 보관 기간·열람 화면 — [08 D-AUDIT](./08-human-actions.md#2-결정-잠정-기본값으로-진행-중)). 지금은 조회 API·화면이 없고 DB에서 직접 본다:
  ```sql
  SELECT created_at, action, actor_id, target_user_id, details, request_id
    FROM audit_logs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 100;
  ```
- 02 §3의 "감사 로그(Phase 2)"는 모든 조치·열람 화면·내보내기를 말한다. MVP는 위 관리 조치만 남긴다.

---

## 5. 메트릭

- Prometheus 텍스트 형식. API `GET /api/v1/metrics`, Gateway `GET :4001/metrics`, Worker `GET :4002/metrics`. 프로세스(인스턴스)마다 따로 긁는다.
- **접근 제한**: `Authorization: Bearer <WEAVE_METRICS_TOKEN>`만 통과. 토큰이 없거나 틀리면, 사용자 세션 토큰이면, 토큰을 설정하지 않았으면 **404**. 리버스 프록시에서 `/api/v1/metrics`·`/metrics`·`/health*`를 외부로 내보내지 않는다(이중 방어).
- 의존성을 늘리지 않으려고 카운터·게이지·히스토그램만 직접 구현했다(`common/metrics/metrics.ts`). p95는 Prometheus에서 `histogram_quantile(0.95, sum by (le, route) (rate(weave_http_request_duration_seconds_bucket[5m])))`.

| 메트릭                                                   | 종류      | 역할         | 라벨                                                 |
| -------------------------------------------------------- | --------- | ------------ | ---------------------------------------------------- |
| `weave_http_requests_total`                              | counter   | api          | method, route(템플릿 `:wid`), status                 |
| `weave_http_request_duration_seconds`                    | histogram | api          | method, route                                        |
| `weave_event_publish_duration_seconds`                   | histogram | api, worker  | – (커밋 직후 → PUBLISH 완료)                         |
| `weave_event_publish_failures_total`                     | counter   | api, worker  | –                                                    |
| `weave_events_republished_total`                         | counter   | worker       | – (PUBLISH 누락 재발행, 04 §7.4)                     |
| `weave_ws_connections`                                   | gauge     | gateway      | –                                                    |
| `weave_ws_connections_opened_total` · `_closed_total`    | counter   | gateway      | closed: reason (`normal` 1000 · `going_away` 1001 · `restart` 1012 · `app_4xxx` · `other`) — 클라이언트가 보낸 임의 코드로 시계열이 늘지 않게 묶는다 |
| `weave_ws_upgrades_rejected_total`                       | counter   | gateway      | status (401·403·503)                                 |
| `weave_jobs_backlog`                                     | gauge     | worker       | kind (지금 실행할 수 있는데 아직 남은 작업)          |
| `weave_jobs_oldest_age_seconds`                          | gauge     | worker       | kind                                                 |
| `weave_jobs_dead`                                        | gauge     | worker       | kind (5번 실패해 포기)                               |
| `weave_jobs_processed_total` · `weave_jobs_failed_total` | counter   | worker       | kind (+ dead)                                        |
| `weave_job_duration_seconds`                             | histogram | worker       | kind                                                 |
| `weave_cron_failures_total`                              | counter   | worker       | task                                                 |
| `weave_retention_purged_total`                           | counter   | worker       | kind (`message_body`·`message_file`·`push_job`·`invite`·`invite_link`·`session`·`auth_token`, 05 §3.9) |
| `weave_cursor_ahead_total`                               | counter   | gateway, api | path (`ws`·`sync`). 0이 아니면 seq가 되감긴 것(§6.1) |

- 경로 라벨은 템플릿이라 ID마다 시계열이 생기지 않는다. 메시지 전달 지연(커밋 → 클라이언트 수신, 02 §4 p95 300ms)은 이벤트에 시각을 싣지 않아(계약 변경) 서버 메트릭으로 내지 않는다. 부하 테스트(k6, `tests/load`)와 클라이언트 측정으로 본다.

### 5.1 알림 기준 (제안)

| 조건                                                        | 수준                      |
| ----------------------------------------------------------- | ------------------------- |
| readiness 실패 2분 이상 (어느 역할이든)                     | 긴급                      |
| API p95 > 500ms 10분, 5xx 비율 > 1% 5분                     | 경고                      |
| `weave_event_publish_duration_seconds` p95 > 100ms 10분     | 경고                      |
| `weave_jobs_oldest_age_seconds` > 60초 (notify·push) 5분    | 경고                      |
| `weave_jobs_dead` 증가                                      | 경고 (작업 확인)          |
| `weave_cursor_ahead_total` 증가 (복구·장애 조치가 없었는데) | 경고 (seq 되감김 조사)    |
| `weave_events_republished_total` 증가율 > 0 지속            | 경고 (Redis PUBLISH 문제) |
| `weave_ws_connections` 급감 (5분에 50% 이상)                | 경고                      |

🧑 Prometheus·알림 채널(누가 받나) — [08 R9](./08-human-actions.md#3-외부-자원-요청-사내-베타-전).

---

## 6. 백업과 복구

### 6.1 PostgreSQL

- **가정**: 관리형 또는 사내 DB에서 **연속 아카이빙 + PITR**(WAL 보관 7일)과 **매일 전체 백업**(30일 보관). 🧑 보관 기간·RPO/RTO — [08 D-BACKUP](./08-human-actions.md#2-결정-잠정-기본값으로-진행-중). 잠정 목표: RPO 5분, RTO 1시간(업무시간 99.5%, 02 §4).
- PITR을 쓸 수 없는 환경이면 최소한 `pg_dump`를 매일 돈다:
  ```bash
  # 백업 (커스텀 형식, 압축). events 파티션은 48시간치라 함께 떠도 작다
  pg_dump --format=custom --no-owner --file="weave-$(date +%F).dump" "$WEAVE_DATABASE_URL"
  # 검증: 목록을 읽을 수 있는지
  pg_restore --list "weave-$(date +%F).dump" > /dev/null
  ```
- 복구 절차 (`pg_dump`):
  1. API·Gateway·Worker를 내린다(쓰기 중지). 웹은 "연결 중…"으로 기다린다.
  2. pg_bigm이 설치된 PostgreSQL 17에 빈 DB를 만든다(05 §7 R1). 확장(`citext`, `pg_bigm`)은 덤프에 들어 있다. 복원 계정에 확장 생성 권한이 없으면 관리자가 먼저 만들고, 3번의 "already exists" 오류는 무시한다.
  3. `pg_restore --no-owner --dbname="$NEW_URL" weave-YYYY-MM-DD.dump`
  4. `pnpm db:migrate`로 백업 뒤에 추가된 마이그레이션을 적용한다(백업 시점의 `drizzle.__drizzle_migrations`가 함께 복원된다).
  5. **이벤트 seq를 앞으로 건너뛴다**(필수): `UPDATE workspace_event_counters SET last_seq = last_seq + 100000;` — 아래 "복구 뒤 커서" 참고.
  6. Worker → API → Gateway 순서로 올린다. Worker가 시작할 때 `events` 파티션을 다시 만든다.
- **복구 뒤 커서 — 서버가 자동으로 감지한다**: 클라이언트 커서가 복구된 `workspace_event_counters`보다 앞서 있으면 Gateway·`/sync`가 그 워크스페이스에 `resync_required`(`resyncRequired`)를 보내고 클라이언트는 bootstrap을 다시 받는다(04 §7.5 4, `replayStart`의 `ahead`). 감지되면 `weave_cursor_ahead_total{path=ws|sync}`가 오르고 warn 로그(`client cursor ahead of server`)가 남는다 — 복구·장애 조치를 하지 않았는데 오르면 조사한다.
  - **5번(seq 건너뛰기)은 보조 절차로 여전히 한다.** 자동 감지는 "커서 > 서버 seq"일 때만 동작한다. 복구 뒤 쓰기가 다시 시작돼 카운터가 클라이언트 커서를 **따라잡은 뒤에** 재접속하는 클라이언트는 앞섬으로 보이지 않고, 되감긴 구간(이미 가진 seq)의 새 이벤트를 놓친다. 카운터를 재전송 한도(`MAX_REPLAY` 1만)보다 크게 건너뛰면 그런 클라이언트도 "1만 건 넘게 밀림"으로 resync를 받는다. 대화방 `channels.last_seq`도 되감기지만 resync로 클라이언트 캐시가 새로 채워져 섞이지 않는다.
  - **살아 있는 연결**: Gateway의 정렬기는 메모리에 다음 seq를 들고 있어, 재시작하지 않으면 되감긴 seq의 이벤트를 이미 받은 것으로 버린다. 복구·손실 있는 장애 조치 뒤에는 **Gateway를 모두 재시작**한다(1012 → 재접속 → 위 감지).
- 백업 시점 이후 메시지는 사라진다 — 사용자 공지가 필요하다.
- 🧑 복구 리허설: 사내 베타 전에 한 번, 스테이징에서 위 절차를 실제로 해 본다(§9 체크리스트).

### 6.2 스토리지

| 경로                                                | 무엇                                         | 백업                                                                                                           |
| --------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `ws/{wid}/files/{fid}/original`                     | 메시지에 첨부한 파일 원본                    | **필수**. 버킷 버전 관리 + 다른 영역 복제(또는 매일 동기화). 다시 만들 수 없다                                 |
| `ws/{wid}/files/{fid}/thumb_{size}.webp`            | Worker가 원본에서 만든 썸네일                | 선택. 없어지면 `file.process` 작업을 다시 넣어 만든다                                                          |
| `users/{uid}/avatar/v{n}/…`, `ws/{wid}/icon/v{n}/…` | 아바타 32/72/192px, 워크스페이스 아이콘 webp | **함께 백업**. 업로드 원본(`users/{uid}/avatar/originals/…`)은 처리 뒤 쓰지 않으므로 이 webp가 사실상 원본이다 |
| `ws/{wid}/uploads/{id}`                             | 올리는 중·처리 전 파일                       | 불필요. 24시간 안에 첨부되지 않으면 Worker가 지운다(`cleanupFiles`)                                            |

- DB와 스토리지 백업 시점이 다르면 "DB에는 있는데 객체가 없는" 파일이 생길 수 있다. 서명 URL은 발급되지만 스토리지가 404를 돌려준다(화면에서 미리보기·다운로드 실패). 반대(객체만 남음)는 정리 작업이 DB 행을 기준으로 돌기 때문에 지워지지 않으므로 수동 정리. 그래서 스토리지 복구 시점은 DB 복구 시점과 같거나 **뒤**로 맞춘다.
- 🧑 스토리지 제품과 버전 관리·복제 가능 여부 — [08 R6·R7](./08-human-actions.md#3-외부-자원-요청-사내-베타-전).

### 6.3 Redis

- 보존할 상태가 거의 없다: Pub/Sub(휘발), 프레즌스·티켓·Rate limit(TTL), `jobs:wake`(깨우기 신호일 뿐, 작업은 DB `jobs`). AOF는 켜되 백업은 하지 않는다. Redis를 새로 띄우면 사용자는 재접속하고, 프레즌스는 1분 안에 다시 채워진다. 폐기 세션 표시(`revoked:{sid}`)가 사라져도 Gateway가 30초마다 DB `sessions`를 다시 확인한다(04 §7.7).

### 6.4 마이그레이션 롤백 전략

- **롤백 스크립트(down migration)는 없다. 전진 전용이다.** Drizzle Kit은 down을 만들지 않고, CI에도 롤백 검증 단계가 없다.
  > 📝 **보정(2026-12-09 OPS)**: 05 §6의 "CI에서 롤백 스크립트를 검증한다"는 구현된 적이 없어 고쳤다. 이유: 손으로 쓴 down은 검증하기 어렵고 데이터 손실 위험이 크다. 대신 아래 규칙으로 "되돌릴 필요가 없게" 만든다.
- 규칙(05 §6, `db-migration` 스킬 §4): 모든 마이그레이션은 **이전 코드와 함께 동작**해야 한다(확장 → 배포 → 축소). 컬럼 삭제·이름 변경은 두 번의 배포로 나눈다. NOT NULL은 NULL 허용 → 백필 → SET NOT NULL. CHECK는 `NOT VALID` → `VALIDATE`. 큰 테이블 인덱스는 `CONCURRENTLY`.
- 배포가 잘못되면: **코드만 이전 버전으로 되돌린다**(스키마는 앞선 채로 둔다 — 위 규칙 덕분에 이전 코드가 동작한다). 스키마 자체가 잘못됐으면 그것을 고치는 **새 마이그레이션**을 낸다. 데이터가 망가졌을 때만 §6.1 PITR로 사고 직전 시점에 복구한다.
- 적용 전에 확인: 운영 데이터 크기에서 잠금 시간(`lock_timeout = '5s'`로 실행해 오래 걸리면 실패하게), 스테이징 적용.

---

## 7. 장애 대응

### 7.1 Gateway 하나가 내려감 / 배포

- 새 Gateway의 첫 구독은 정렬기를 만든 뒤 DB 카운터로 한 번 더 따라잡는다. 재시작 직후 몰리는 재구독 사이에 발행된 메시지가 다음 이벤트까지 묶이지 않는다(04 §7.4 보정 1a. QA C1·C1'에서 34~42초 지연이 있었던 문제).
- 그 Gateway의 연결이 1012(배포) 또는 비정상 끊김(장애)으로 끊긴다. 클라이언트는 재접속 → 로드밸런서가 남은 Gateway로 보낸다(sticky 불필요). 커서로 빠진 이벤트를 받으므로 유실은 없다(04 §7.5).
- 웹 동작(RT-04, 2026-12-09): 1012면 백오프 대신 0~5초 랜덤 뒤 재접속하고(4,000 연결·티켓 발급이 5초에 걸쳐 퍼진다), 연속 실패 수·`/sync` 폴백에 세지 않는다. 1012 뒤 5초 동안은 "연결 중…" 배너를 띄우지 않고, 그 안에 붙지 못하면 띄운다. ready 없이 1012가 연속 3번을 넘으면 보통 백오프(지터 포함 0.5~1 → 1~2 → 2~4 → 4~8초 … 최대 30초, 3번 실패 뒤 `/sync`)로 돌아간다. 4008·4001은 따로 처리한다(`apps/web/src/realtime/socket.ts`).
- 확인: `weave_ws_connections`가 다른 인스턴스로 옮겨 가는지, `weave_ws_upgrades_rejected_total{status="503"}`.

### 7.2 Redis가 내려감

| 영향                    | 동작                                                                                                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 실시간 전달 (PUBLISH)   | 실패 → 이벤트는 DB `events`에 남는다(`published_at IS NULL`). Redis가 돌아오면 Worker 재발행(1초 주기)이 보낸다                                                                                            |
| WS 티켓 발급·Rate limit | 티켓 발급 실패 → 새 연결 불가. 웹은 3번 실패 뒤 `/sync` 폴백(15초)으로 따라잡는다                                                                                                                          |
| 쓰기 API                | Rate limit이 Redis를 써서 실패할 수 있다(5xx). 메시지 쓰기 자체는 DB라 Redis가 돌아오면 정상                                                                                                               |
| 프레즌스·입력 중        | 멈춘다                                                                                                                                                                                                     |
| readiness               | 모든 역할 503 → 로드밸런서가 모두 빼면 전면 중단처럼 보인다. 🧑 Redis 장애 때 API를 readiness에서 빼지 않을지(쓰기는 일부 되므로) — [08 D-OPS-REDIS](./08-human-actions.md#2-결정-잠정-기본값으로-진행-중) |

- Gateway의 Redis **구독 연결만** 잠깐 끊긴 경우(blip): 다시 구독이 끝나면 Gateway가 DB 카운터와 비교해 그 사이 이벤트를 메운다(04 §7.4 보정 2). 연결 중인 클라이언트는 끊기지 않는다. 로그 `gateway filled events from db`(`reason: resubscribed`).

복구 뒤: 클라이언트가 재접속하고 커서로 따라잡는다. `weave_events_republished_total`이 한 번 튀는 것은 정상.

### 7.3 DB 장애 조치(failover)

- Primary가 바뀌는 동안(보통 30초~2분) 쓰기·읽기 모두 실패하고 readiness는 503. liveness는 200이라 재시작하지 않는다.
- `pg.Pool`은 끊긴 연결을 버리고 새로 맺는다. **접속 주소는 DNS·VIP(장애 조치 때 따라가는 이름)**를 써야 한다 — 인스턴스 IP를 직접 쓰면 재시작해야 한다.
- 진행 중이던 트랜잭션은 롤백된다. 이벤트·작업은 같은 트랜잭션이라 반쯤 남지 않는다. 클라이언트의 낙관적 전송은 `clientMsgId`로 재시도해 중복 없이 들어간다(MSG-01).
- 비동기 복제본으로 넘어가면 마지막 몇 초의 커밋이 사라질 수 있다 → 클라이언트 커서가 서버보다 앞선다. 서버가 이를 감지해 resync를 보낸다(§6.1). 그래도 **Gateway를 모두 재시작하고, §6.1 5번처럼 `workspace_event_counters`를 건너뛰는 것**을 보조 절차로 한다(카운터가 커서를 따라잡은 뒤 오는 클라이언트·살아 있는 연결 대비). 동기 복제(또는 손실 없는 장애 조치)면 필요 없다. 🧑 복제 방식 — [08 D-BACKUP](./08-human-actions.md#2-결정-잠정-기본값으로-진행-중).

### 7.4 Worker가 멈춤

- 알림·메일·썸네일이 늦어진다(`weave_jobs_oldest_age_seconds`). 작업은 DB에 남으므로 Worker를 다시 띄우면 처리된다. 메시지 전송·실시간 전달은 영향 없음(PUBLISH 재발행만 늦어진다).

#### 7.4.1 보관 기간 정리(`deleted-message-purge`·`expired-auth-cleanup`) 보기·멈추기

- 무엇: 지운 지 30일 지난 메시지 본문, 만료·폐기된 초대(30일)·세션·`auth_tokens`(7일)를 1시간마다 지운다(04 §8.7, 05 §3.9). 되돌릴 수 없다(복구는 백업, §6).
- 보기: `weave_retention_purged_total{kind}` 증가량, info 로그 `msg=retention job=deleted-message-purge`(건수만, 본문 없음), 실패는 `weave_cron_failures_total{task="deleted-message-purge"}`·error 로그. 남은 양: `SELECT count(*) FROM messages WHERE deleted_at < now() - interval '30 days' AND (content_json IS NOT NULL OR content_text <> '')`(부분 인덱스 `messages_deleted_unpurged`).
- 하나만 돈다: Worker마다 시도하지만 advisory lock(`pg_try_advisory_lock(1464156502, hashtext('<작업 이름>'))`)을 잡은 하나만 실행한다. 지금 누가 쥐었는지는 `SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND classid = 1464156502`.
- 멈추기: Worker에 SIGTERM을 보내면 배치(500건, 한 문장) 사이에서 멈추고 지금 배치는 커밋한다(§3.2). 정리를 잠시 막으려면 다른 세션에서 같은 잠금을 쥐고 있으면 된다(`SELECT pg_advisory_lock(1464156502, hashtext('deleted-message-purge'))`, 그 연결을 닫으면 풀린다). 기간 변경은 `provisional.ts`(08 §2 D-Q3·D-RETENTION) 한 곳.

### 7.5 스토리지 장애

- 업로드·다운로드 URL은 서명만 하므로 발급은 되지만 브라우저 요청이 실패한다. API readiness 503(storage down). 🧑 스토리지 장애 때 API를 빼지 않을지 — D-OPS-REDIS와 함께 정한다.

### 7.6 CPU 경합·쓰기 몰림 (분석, 코드 변경 없음)

**결론: 조용한 머신에서는 목표를 지키지만, CPU가 모자라면 워크스페이스 이벤트 카운터 행 잠금에서 같은 워크스페이스의 쓰기가 줄을 선다. 이번에는 코드를 바꾸지 않고, 분리된 부하 발생기와 운영 사양으로 다시 잰 뒤 정한다(00 §4 열린 질문).**

| 측정 (11주차 k6, 같은 4코어 머신) | 전달 지연 p95 | 관찰 |
|---|---|---|
| 조용할 때, 2,000 연결·초당 50건 | 106ms | 잠금 대기 거의 없음. api CPU 평균 38% |
| 다른 작업이 2~3.8코어 사용 | 약 5.5초 (실제 전송 약 36건/초, POST p95 6~7초) | `pg_stat_activity` 1초 샘플에서 `workspace_event_counters` UPDATE의 `Lock/transactionid` 대기와 `idle in transaction`(앱이 다음 문장을 늦게 보냄)이 많다 (`tests/load/sample-pg.sh`) |

- 원인: `workspace_event_counters` 행 잠금은 `UPDATE … RETURNING`부터 COMMIT까지 잡힌다. 그 사이 문장은 `events` INSERT 하나와 COMMIT이라 DB 왕복 2번이다(`Publisher.record`, 작업 INSERT는 이미 카운터 앞). API 프로세스가 CPU 경합으로 느리면 잠금을 쥔 채 Node 이벤트 루프를 기다리는 시간이 길어져, 같은 워크스페이스의 쓰기가 이 구간에서 줄을 선다(05 §7 R2).
- 개선안(먼저 할 것): 카운터 UPDATE와 events INSERT를 CTE 한 문장(`WITH c AS (UPDATE … RETURNING) INSERT INTO events SELECT …`)으로 합쳐 잠금 구간의 왕복을 1번 줄인다. 그다음 안은 API 인스턴스에 CPU를 넉넉히 주는 것(운영 사양)과, 워크스페이스 한 곳의 쓰기가 05 §7 R2 기준(초당 200건)에 가까워지면 대화방 단위 스트림으로 나누는 것이다.
- 결정: **이번에는 바꾸지 않는다.** 이유: 잠금 대기는 부하 발생기·다른 작업이 같은 머신의 CPU를 빼앗을 때만 보였고, 운영 서버는 부하 발생기와 CPU를 나눠 쓰지 않는다. 바꿀 근거: 분리된 부하 발생기로 다시 잰 결과(08 T12)에서 p95가 300ms를 넘거나 잠금 대기가 보일 때, 또는 운영 지표에서 API p95가 §5.1 경고 수준일 때.
- API DB 풀 `max: 10`(`common/infra/connections.ts`): 검색(SearchProvider, 3초 제한)이 같은 풀을 쓰므로, 느린 검색이 몰리면 쓰기도 풀에서 기다린다. 인스턴스 2대 × 3역할 × 10 = 60 연결로 DB `max_connections`에는 여유가 있다. 바꿀 근거: 부하 중 풀 대기(`pool.waitingCount`)가 0보다 큰 시간이 길 때 — 그때는 검색 전용 풀을 따로 두는 것이 먼저다(검색이 쓰기를 막지 않게). 메트릭에 `pool.waitingCount`를 내는 것은 다음 과제.

---

## 8. 운영 보안

- 비밀값은 비밀 저장소에서 환경변수로 주입한다. `.env.example`에는 개발용 값만 둔다.
- `/metrics`·`/health*`는 외부로 내보내지 않는다(§5). 메트릭 토큰은 Prometheus에만 준다.
- 운영 HTTPS·보안 헤더 확인은 08 §4.1 T7·T8.

---

## 9. 사내 베타 전 체크리스트

| #   | 항목                                                                     | 확인 방법                                     | 담당            |
| --- | ------------------------------------------------------------------------ | --------------------------------------------- | --------------- |
| B1  | 운영 환경변수로 3역할이 모두 기동 (`productionIssues` 통과)              | 스테이징 기동 로그, 경고(`config: true`) 검토 | 인프라 + 백엔드 |
| B2  | 로드밸런서가 readiness로 투입·제외, liveness로 재시작                    | 인스턴스 하나에서 DB를 끊어 503 → 제외 확인   | 인프라          |
| B3  | 배포 때 WS가 1012로 끊기고 다른 Gateway로 재접속, 메시지 유실 없음       | 두 브라우저로 대화하며 Gateway 순차 재시작    | QA              |
| B4  | 종료 중 진행 요청이 끝까지 응답 (API 순차 재시작 중 5xx 0건)             | k6 부하 중 재시작                             | QA              |
| B5  | 로그 수집 연결, `requestId`로 요청 하나를 따라갈 수 있음, 비밀 값 없음   | 로그 시스템에서 검색                          | 🧑 R8           |
| B6  | Prometheus가 3역할 `/metrics`를 토큰으로 수집, §5.1 알림 연결            | 대시보드                                      | 🧑 R9           |
| B7  | `/metrics`·`/health*`가 외부 주소에서 막힘, 프록시가 들어온 `X-Request-Id`를 덮어씀(§4.1) | 외부에서 curl → 404/403, 임의 `X-Request-Id`를 보내 로그 확인 | 인프라          |
| B8  | DB 백업·PITR 켜짐, 복구 리허설 1회 (§6.1)                                | 스테이징 복구 시간 기록                       | 🧑 D-BACKUP     |
| B9  | 스토리지 버전 관리·복제 (§6.2)                                           | 객체 삭제 후 복원                             | 🧑 R6           |
| B10 | 마이그레이션을 스테이징에 먼저 적용, 이전 코드로 동작 확인 (§6.4)        | 배포 절차                                     | 백엔드          |
| B11 | 감사 로그: 역할 변경·비활성화·소유권 이전이 남는지                       | §4.4 SQL                                      | QA              |
| B12 | 운영 HTTPS·보안 헤더 (08 §4.1 T7·T8)                                     | –                                             | 🧑 R4           |
| B13 | Entra 연결 전 베타라면 `WEAVE_AUTH_PASSWORD_LOGIN` 결정과 더미 계정 정리 | –                                             | 🧑 D-OPS-LOGIN  |
| B14 | 장애 연락 체계(누가 받고 누가 결정하나)                                  | –                                             | 🧑 R9           |

---

## 10. 웹·데스크톱에 남은 일

- ~~**웹(RT-04)** 1012 지터 재접속~~ → 2026-12-09 구현(§7.1, 04 §7.7). 실제 Gateway 순차 재시작으로 배너가 안 보이는지는 B3에서 사람이 확인
- **웹**: 클라이언트 측 지표(메시지 전송→확정 시간, 재연결 횟수, resync 횟수, 04 §11.3)를 보낼 곳이 아직 없다.
- **데스크톱**: 셸은 웹을 로드하므로 따로 할 일 없음. 셸 로그 수집(크래시 리포트) 여부는 🧑(04 §11.3 Sentry 가정).
