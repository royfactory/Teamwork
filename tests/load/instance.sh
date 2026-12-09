#!/usr/bin/env bash
# 부하·카오스 테스트용 별도 서버 인스턴스 (개발 서버 pnpm dev와 분리)
#
#   tests/load/instance.sh build            # apps/server/dist-load 로 한 번 빌드 (dev의 tsc --watch가 dist를 계속 고치므로 분리)
#   tests/load/instance.sh infra            # 전용 Redis 컨테이너(6390) + DB weave_load (마이그레이션 + 기본 시드)
#   tests/load/instance.sh start [api|gateway|worker|all]
#   tests/load/instance.sh stop  [api|gateway|worker|all]   # SIGTERM (graceful)
#   tests/load/instance.sh kill  [api|gateway|worker]       # SIGKILL (카오스)
#   tests/load/instance.sh migrate          # weave_load에 새 마이그레이션 적용 (다시 빌드한 뒤)
#   tests/load/instance.sh status
#   tests/load/instance.sh clean            # 프로세스 정지 + Redis 컨테이너 삭제 + DB weave_load 삭제 + dist-load 삭제
#
# 포트: api 4100, gateway 4101, worker 운영 포트 4102 (새 빌드). Redis: localhost:6390 (컨테이너 weave-load-redis). DB: weave_load (공유 postgres)
# 부하 인스턴스 전용 설정: WEAVE_TRUST_PROXY=1 (로그인 IP 한도 30/분을 사용자별 X-Forwarded-For로 나눔 — README 참고)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SERVER="$ROOT/apps/server"
RUN="${WEAVE_LOAD_RUN_DIR:-/tmp/weave-load}"
mkdir -p "$RUN/logs" "$RUN/pids"

PG_CONTAINER="${WEAVE_LOAD_PG_CONTAINER:-sae-a-weave-postgres-1}"
REDIS_CONTAINER=weave-load-redis
REDIS_PORT=6390
DB=weave_load

export NODE_ENV=development
export WEAVE_API_PORT=4100
export WEAVE_GATEWAY_PORT=4101
# 새 빌드의 Worker 운영 포트(기본 4002)는 개발 Worker와 겹친다
export WEAVE_WORKER_PORT=4102
export WEAVE_WEB_ORIGIN=http://localhost:5173
export WEAVE_PUBLIC_API_URL=http://localhost:4100/api/v1
export WEAVE_DATABASE_URL="postgres://weave:weave@localhost:5432/$DB"
export WEAVE_REDIS_URL="redis://localhost:$REDIS_PORT"
export WEAVE_JWT_SECRET=weave-load-jwt-secret-0123456789abcdef
export WEAVE_LOG_LEVEL="${WEAVE_LOG_LEVEL:-warn}"
export WEAVE_MAIL_DRIVER=memory
export WEAVE_PUSH_DRIVER=memory
export WEAVE_PUSH_ALLOWED_HOSTS=push.example
export WEAVE_S3_BUCKET=weave-load
export WEAVE_TRUST_PROXY=1

roles() { if [[ "${1:-all}" == all ]]; then echo api gateway worker; else echo "$1"; fi; }

pid_of() { [[ -f "$RUN/pids/$1" ]] && cat "$RUN/pids/$1" || true; }
alive() { local p; p=$(pid_of "$1"); [[ -n "$p" ]] && kill -0 "$p" 2>/dev/null; }

case "${1:-}" in
  build)
    (cd "$SERVER" && npx tsc -p tsconfig.build.json --outDir dist-load)
    ;;
  infra)
    docker run -d --name "$REDIS_CONTAINER" -p "$REDIS_PORT:6379" redis:7.4.7-alpine >/dev/null
    docker exec "$PG_CONTAINER" createdb -U weave "$DB"
    (cd "$ROOT/packages/db" && node dist/cli/migrate.js && node dist/cli/seed.js --messages=2000)
    ;;
  start)
    for r in $(roles "${2:-all}"); do
      if alive "$r"; then echo "$r already running ($(pid_of "$r"))"; continue; fi
      (cd "$SERVER" && exec nohup node dist-load/main.js --role="$r" >>"$RUN/logs/$r.log" 2>&1) &
      echo $! >"$RUN/pids/$r"
      echo "$r started ($(pid_of "$r"))"
    done
    ;;
  stop | kill)
    sig=TERM; [[ "$1" == kill ]] && sig=KILL
    for r in $(roles "${2:-all}"); do
      if alive "$r"; then kill -"$sig" "$(pid_of "$r")"; echo "$r $sig"; fi
      rm -f "$RUN/pids/$r"
    done
    ;;
  migrate)
    (cd "$ROOT/packages/db" && node dist/cli/migrate.js)
    ;;
  status)
    for r in api gateway worker; do
      if alive "$r"; then echo "$r up ($(pid_of "$r"))"; else echo "$r down"; fi
    done
    curl -fsS "localhost:4100/api/v1/health" >/dev/null && echo "api health ok" || echo "api health FAIL"
    curl -fsS "localhost:4101/health" >/dev/null && echo "gateway health ok" || echo "gateway health FAIL"
    ;;
  pids)
    for r in api gateway worker; do echo "$r $(pid_of "$r")"; done
    ;;
  clean)
    "$0" stop all || true
    docker rm -f "$REDIS_CONTAINER" >/dev/null 2>&1 || true
    docker exec "$PG_CONTAINER" dropdb -U weave --if-exists --force "$DB" || true
    rm -rf "$SERVER/dist-load"
    ;;
  *)
    sed -n 2,15p "$0"
    exit 1
    ;;
esac
