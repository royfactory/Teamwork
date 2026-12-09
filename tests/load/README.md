# tests/load — 부하·재연결 시험 (k6)

02 §4 목표: **WebSocket 2,000 연결, 초당 50 메시지, 전달 지연 p95 ≤ 300ms**, 재연결하면 유실 없이 복구.

> 부하 발생기(k6)와 서버(api·gateway·worker·postgres·redis)가 **같은 4코어 머신**에서 돈다. 수치는 참고용이다.
> 운영 판단은 분리된 부하 발생기로 다시 잰다.

## 구성

| 파일 | 하는 일 |
|---|---|
| `instance.sh` | 개발 서버(`pnpm dev`)와 분리된 **부하 인스턴스**: api 4100, gateway 4101, worker. DB `weave_load`(공유 postgres), Redis 컨테이너 `weave-load-redis`(6390) |
| `prep/load-users.sql` | 사용자 2,000명(`load0001`~`load2000@sae-a.test`, 비밀번호 `weave-dev-1234`), 워크스페이스 4개 × 500명, 워크스페이스마다 `#general`(500명) + `fan-01`~`fan-10`(50명씩). 다시 실행하면 지우고 새로 넣는다 |
| `prep/login.mjs` | 2,000명 로그인 → access token(15분) → `/tmp/weave-load/data/users.json`. k6는 연결 직전에 이 토큰으로 WS 티켓(30초, 1회용)을 받는다 |
| `lib/weave.js` | k6 공용: WS 수신기(지연·유실·중복·순서 측정), REST 전송(같은 `clientMsgId`로 재시도) |
| `ws-fanout.js` | 2,000 연결 유지 + REST 초당 50건, 받는 쪽 지연 p50/p95/p99, 연결 성공률, 유실·중복·순서 위반 |
| `ws-ramp.js` | 연결 500 → 1,000 → 2,000 (단계마다 150초), 전송은 초당 50건 고정. 단계별 지연 |
| `sample-procs.mjs` | api·gateway·worker·redis·postgres·k6의 CPU%(2초 구간)·RSS 샘플링 |
| `run.sh` | 토큰 받기 → 샘플러 → k6 → `/tmp/weave-load/results/<시나리오>-<시각>{.json,-procs.json,-k6.txt}` |
| `sample-pg.sh` | `weave_load` DB 연결 상태·대기 이벤트 1초 샘플 (잠금 대기 근거) |
| `chaos/chaos-client.mjs`, `chaos/run-case.sh` | 재연결·유실 카오스 (아래) |

## 실행

```bash
# 0) 처음 한 번: 빌드(dist-load, dev의 tsc --watch와 분리) + 전용 Redis·DB
tests/load/instance.sh build
tests/load/instance.sh infra
tests/load/instance.sh start all && tests/load/instance.sh status

# 1) 사용자 준비 (CSV 매핑 출력)
mkdir -p /tmp/weave-load/data
docker exec -i sae-a-weave-postgres-1 psql -q -U weave -d weave_load \
  < tests/load/prep/load-users.sql > /tmp/weave-load/data/users.csv

# 2) 시나리오 (run.sh가 매번 새 토큰을 받는다)
tests/load/run.sh ws-fanout                      # 기본: 2,000 연결, 50건/초, 5분, fan(50명) 채널
tests/load/run.sh ws-fanout TARGET=general DURATION_S=300   # 500명 #general로 (전달 건수 10배)
tests/load/run.sh ws-ramp

# k6만 직접:
docker run --rm --network host -v $PWD/tests/load:/scripts -v /tmp/weave-load/data:/data \
  -v /tmp/weave-load/results:/out grafana/k6:latest run /scripts/ws-fanout.js

# 3) 정리
tests/load/instance.sh clean     # 프로세스, weave-load-redis 컨테이너, DB weave_load, apps/server/dist-load 삭제
rm -rf /tmp/weave-load
```

### 측정 방법
- **지연**: 보내는 VU가 POST 직전 `Date.now()`를 본문(`LT|<ms>|<runId>|<보낸 사람>`)에 넣고, 받는 소켓이 `message.created`를 받은 시각과 뺀다. 같은 머신이라 시계 차이가 없다. REST 처리 + 커밋 + PUBLISH + 게이트웨이 + 전송이 모두 들어간다.
- **유실**: 채널별 메시지 `seq`는 연속이므로 받는 소켓마다 구멍을 센다(`deliveries_gap_opened`, 끝까지 안 메워진 것 `deliveries_missing_at_end`). 전체로는 `deliveries_expected`(성공한 전송 × 채널 멤버 수) − `deliveries_unique`.
- **중복**: 같은 채널 `seq`를 두 번 받음. **순서 위반**: 구멍이 난 뒤 늦게 온 것(`deliveries_out_of_order`) + 워크스페이스 이벤트 `seq`가 줄어듦(`event_seq_violation`).
- **연결 성공률**: `ws_ready / ws_attempts` (`ready` 프레임까지 받은 것만 성공).
- 보내는 사람: fan 채널 40개 × 5명 = 200명(사용자당 0.25건/초, 한도 5건/초의 1/20).

### 부하 인스턴스에서만 바꾼 설정
- `WEAVE_TRUST_PROXY=1`: 로그인 IP 한도(`login-ip` 30회/분, ADM-04)를 사용자마다 다른 `X-Forwarded-For`로 나눈다. 2,000명 로그인이 25초 걸린다. **한도 값 자체는 바꾸지 않았다.**
- `WEAVE_MAIL_DRIVER=memory`, `WEAVE_PUSH_DRIVER=memory`, `WEAVE_LOG_LEVEL=warn`, `WEAVE_S3_BUCKET=weave-load`.
- 다른 한도(메시지 5건/초/사용자, 티켓 30회/분/사용자)는 그대로. 시나리오가 한도 안에서 돌도록 보내는 사람을 나눴다.

## 재연결·유실 카오스 절차

자동화한 것은 `apps/server/test/integration/rt-chaos.test.ts`
(`cd apps/server && WEAVE_TEST_KIND=integration npx vitest run test/integration/rt-chaos.test.ts`).
실제 프로세스를 죽이는 것은 **부하 인스턴스에서만** `chaos/run-case.sh <case>`로 한다(공유 postgres/redis 컨테이너는 건드리지 않는다).

`chaos/chaos-client.mjs`: 받는 사람 200명(load-1의 fan-01~04) + 보내는 사람 20명, 초당 10건, 75초. 끊기면 웹처럼
지수 백오프(1s → 30s, 지터)로 재연결하고 마지막 이벤트 seq 커서로 다시 구독한다. 전송은 실패하면 같은 `clientMsgId`로 다시 보낸다.
끝에 채널 seq 기준 유실(끝까지 안 온 것)·중복·순서 위반, 재연결·resync 수, 전송 재시도(201/200), 보낸 시각 5초 구간별 지연을 낸다.
`run-case.sh`는 끝나고 DB에서 같은 clientMsgId 중복, 남은 jobs, `published_at IS NULL` 이벤트를 센다.

| # | 경우 | 명령 | 확인 |
|---|---|---|---|
| C1 | 게이트웨이 SIGKILL 10초 → 재시작 | `chaos/run-case.sh gateway-kill` | 커서로 재구독, 유실·중복·순서 위반 0, resync 없음. **재시작 뒤 실시간 지연**(`bySendTime`) |
| C1' | 게이트웨이 SIGTERM(1012) → 재시작 | `chaos/run-case.sh gateway-term` | 위와 같음 |
| C2 | Worker SIGKILL 20초 → 재시작 | `chaos/run-case.sh worker-kill` | `jobs_left 0`, 메시지 전달 영향 없음 (처리 도중 죽은 작업은 통합 테스트) |
| C3 | API SIGKILL 8초 (전송 중) | `chaos/run-case.sh api-kill` | 메시지 수 = 서로 다른 clientMsgId 수, 재전송 후 모두 201/200 |
| C4 | Redis 컨테이너(전용) 10초 정지 | `chaos/run-case.sh redis-stop` | 재연결, 유실 0, 중복 0, `unpublished_events 0` |
| C5 | 보관 기간보다 오래 오프라인 | 통합 테스트(1만 건 초과, 보관 기간 경과) | WS `resync_required`, `/sync` `resyncRequired: true` |
| C6 | 여러 기기 | 통합 테스트(웹 탭 2 + 데스크톱 1) | 알림 1곳, 읽음 위치·멘션 수 수렴 |

## 결과 기록 (2026-12-09, 같은 4코어 머신, 참고용)

| 시나리오 | 연결 | 전송 | 전달 지연 p50 / p95 / p99 | 유실·중복·순서 | 비고 |
|---|---|---|---|---|---|
| ws-fanout (조용할 때) | 2,000/2,000 | 50건/초 × 300초, POST p95 74ms | 27 / **106** / 427ms | 0 / 0 / 0 | 02 §4 충족 |
| ws-fanout (다른 작업이 2~3코어 사용) | 2,000/2,000 | 목표 50 → 실제 약 36건/초, POST p95 6~7초 | 654 / 5,515 / 5,976ms | 0 / 0 / 0 | CPU 경쟁. 아래 병목 참고 |
| ws-ramp 500 → 1,000 → 2,000 | 2,000/2,000 | 50건/초 | p95 56 → 90 → 132ms, p99 177 → 352 → 500ms | 0 / 0 / 0 | 연결이 몰리는 구간 p95 170ms |

- 프로세스(조용할 때 2,000 연결): api CPU 평균 38%·최대 74%(코어 1개 기준), RSS 약 190MB / gateway 18%·38%, 165MB(연결당 약 15~25KB, 04 §7.7 예산 50KB 안) /
  worker 34%·50%, 173MB / postgres 47%·119% / redis 3%, 10MB / k6 36%.
- 병목 근거(CPU가 부족할 때): `pg_stat_activity` 1초 샘플에서 `workspace_event_counters` UPDATE의 `Lock/transactionid` 대기와
  `idle in transaction`(앱이 다음 문장을 늦게 보냄)이 많다. 워크스페이스마다 카운터 행 하나를 잠근 채 `events` INSERT·COMMIT 왕복을 하므로,
  API 이벤트 루프가 느려지면 같은 워크스페이스의 전송이 줄을 선다(`tests/load/sample-pg.sh`로 다시 볼 수 있다).
