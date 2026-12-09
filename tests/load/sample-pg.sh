#!/usr/bin/env bash
# weave_load DB 연결 상태·대기 이벤트를 1초마다 기록 (병목 근거용): tests/load/sample-pg.sh <초> <out.tsv>
secs=${1:-60}; out=${2:-/tmp/weave-load/results/pg-wait.tsv}
for ((i = 0; i < secs; i++)); do
  docker exec sae-a-weave-postgres-1 psql -U weave -d weave_load -At -F $'\t' -c \
    "SELECT now()::time(0), state, coalesce(wait_event_type,'-'), coalesce(wait_event,'-'), left(regexp_replace(query, '\s+', ' ', 'g'), 70), count(*)
       FROM pg_stat_activity WHERE datname = 'weave_load' AND pid <> pg_backend_pid() GROUP BY 1,2,3,4,5" >>"$out"
  sleep 1
done
