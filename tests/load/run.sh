#!/usr/bin/env bash
# 부하 시나리오 하나 실행: 토큰 새로 받기 → 프로세스 샘플러 → k6 → 결과 /tmp/weave-load/results/<이름>-*.json
#
#   tests/load/run.sh ws-fanout [K6_ENV=값 ...]
#   tests/load/run.sh ws-ramp
#   예: tests/load/run.sh ws-fanout DURATION_S=600 TARGET=general
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
RUN="${WEAVE_LOAD_RUN_DIR:-/tmp/weave-load}"
NAME="$1"; shift
TAG="${NAME}-$(date +%H%M%S)"
mkdir -p "$RUN/data" "$RUN/results"; chmod 777 "$RUN/results"

node "$ROOT/tests/load/prep/login.mjs" "$RUN/data/users.csv" "$RUN/data/users.json"

envs=(); secs=1800
for kv in "$@"; do envs+=(-e "$kv"); done
declare -A P; while read -r r p; do P[$r]=$p; done < <("$ROOT/tests/load/instance.sh" pids)
node "$ROOT/tests/load/sample-procs.mjs" "$secs" "$RUN/results/$TAG-procs.json" \
  api="${P[api]}" gateway="${P[gateway]}" worker="${P[worker]}" \
  docker:weave-load-redis docker:sae-a-weave-postgres-1 docker:"weave-k6-$TAG" >"$RUN/results/$TAG-procs.txt" 2>&1 &
SAMPLER=$!

set +e
docker run --rm --name "weave-k6-$TAG" --network host \
  -v "$ROOT/tests/load:/scripts" -v "$RUN/data:/data" -v "$RUN/results:/out" \
  -e OUT="/out/$TAG.json" "${envs[@]}" \
  grafana/k6:latest run --quiet "/scripts/$NAME.js" >"$RUN/results/$TAG-k6.txt" 2>&1
code=$?
set -e
kill -TERM "$SAMPLER"; wait "$SAMPLER" || true
echo "k6 exit $code → $RUN/results/$TAG.json, $TAG-procs.json, $TAG-k6.txt"
