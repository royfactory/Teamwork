#!/usr/bin/env bash
# 부하 인스턴스 카오스 한 건: chaos-client를 띄우고, 정해진 시점에 프로세스·Redis를 죽였다 살린다.
#
#   tests/load/chaos/run-case.sh gateway-kill    # C1 SIGKILL gateway 10초
#   tests/load/chaos/run-case.sh gateway-term    # C1' SIGTERM gateway (1012 후 재접속)
#   tests/load/chaos/run-case.sh worker-kill     # C2 SIGKILL worker 20초 (멘션 작업 쌓임 → 재시작 후 처리)
#   tests/load/chaos/run-case.sh api-kill        # C3 SIGKILL api 8초 (전송 중 → 같은 clientMsgId 재전송)
#   tests/load/chaos/run-case.sh redis-stop      # C4 docker stop weave-load-redis 10초
#
# 결과: /tmp/weave-load/results/chaos-<case>.json (+ .log). 공유 postgres/redis는 건드리지 않는다
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
INST="$ROOT/tests/load/instance.sh"
RES=/tmp/weave-load/results
CASE="$1"
SECS="${SECS:-75}"
mkdir -p "$RES"

node "$ROOT/tests/load/prep/login.mjs" >/dev/null
node "$ROOT/tests/load/chaos/chaos-client.mjs" "$SECS" 200 20 10 >"$RES/chaos-$CASE.json" 2>"$RES/chaos-$CASE.log" &
CLIENT=$!
sleep 25 # 연결 + 전송 시작 후 20초쯤

case "$CASE" in
  gateway-kill) "$INST" kill gateway; sleep 10; "$INST" start gateway ;;
  gateway-term) "$INST" stop gateway; sleep 3; "$INST" start gateway ;;
  worker-kill) "$INST" kill worker; sleep 20; "$INST" start worker ;;
  api-kill) "$INST" kill api; sleep 8; "$INST" start api ;;
  redis-stop) docker stop weave-load-redis >/dev/null; sleep 10; docker start weave-load-redis >/dev/null ;;
  *) echo "unknown case $CASE"; kill "$CLIENT"; exit 1 ;;
esac
echo "$(date +%T) $CASE injected, waiting for client"
wait "$CLIENT" || true

# 서버 쪽 확인: 같은 clientMsgId 중복, 남은 작업
RUN_ID=$(node -e 'console.log(require(process.argv[1]).runId)' "$RES/chaos-$CASE.json")
docker exec sae-a-weave-postgres-1 psql -U weave -d weave_load -At -c "
  SELECT 'messages', count(*), count(DISTINCT client_msg_id) FROM messages WHERE content_text LIKE 'LT|%|$RUN_ID|%';
  SELECT 'jobs_left', count(*), coalesce(sum(attempts),0) FROM jobs WHERE dead_at IS NULL;
  SELECT 'jobs_dead', count(*), 0 FROM jobs WHERE dead_at IS NOT NULL;
  SELECT 'unpublished_events', count(*), 0 FROM events WHERE published_at IS NULL;" | tee "$RES/chaos-$CASE-db.txt"
