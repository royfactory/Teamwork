/* global __ENV */ // k6 런타임 전역
// 02 §4 · RT-01: WebSocket 2,000 연결, REST로 초당 50 메시지, 받는 쪽 전달 지연 p50/p95/p99
//
// docker run --rm --network host -v $PWD/tests/load:/scripts -v /tmp/weave-load/data:/data \
//   -v /tmp/weave-load/results:/out grafana/k6:latest run /scripts/ws-fanout.js
//
// 환경변수: CONNS(2000) RATE(50) DURATION_S(300) CONNECT_S(90) DRAIN_S(15) SOCKETS_PER_VU(20)
//          SENDERS_PER_CHANNEL(5 → 200명) TARGET(fan|general) RUN_ID OUT(/out/ws-fanout.json)
import exec from 'k6/execution';
import { Counter } from 'k6/metrics';
import { setTimeout } from 'k6/timers';
import { users, openReceiver, sendMessage, pickSenders, summarize, TARGET } from './lib/weave.js';

const CONNS = Number(__ENV.CONNS || 2000);
const RATE = Number(__ENV.RATE || 50);
const DURATION_S = Number(__ENV.DURATION_S || 300);
const CONNECT_S = Number(__ENV.CONNECT_S || 90);
const DRAIN_S = Number(__ENV.DRAIN_S || 15);
const SPV = Number(__ENV.SOCKETS_PER_VU || 20);
const SENDERS = pickSenders(Number(__ENV.SENDERS_PER_CHANNEL || 5));
const missingAtEnd = new Counter('deliveries_missing_at_end');

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'],
  scenarios: {
    sockets: {
      executor: 'per-vu-iterations',
      exec: 'sockets',
      vus: Math.ceil(CONNS / SPV),
      iterations: 1,
      maxDuration: `${CONNECT_S + DURATION_S + DRAIN_S + 60}s`,
    },
    send: {
      executor: 'constant-arrival-rate',
      exec: 'send',
      rate: RATE,
      timeUnit: '1s',
      duration: `${DURATION_S}s`,
      startTime: `${CONNECT_S}s`,
      preAllocatedVUs: Math.max(20, RATE),
      maxVUs: RATE * 6,
    },
  },
  thresholds: {
    // 02 §4 목표
    delivery_ms: ['p(95)<=300'],
    'http_req_duration{name:send}': ['p(95)<1000'],
    'http_req_duration{name:ticket}': ['p(95)<1000'],
  },
};

export function setup() {
  if (users.length < CONNS) throw new Error(`users.json에 ${users.length}명뿐 (CONNS=${CONNS})`);
  return { t0: Date.now(), runId: __ENV.RUN_ID || `r${Date.now()}` };
}

export function sockets(data) {
  const vu = exec.scenario.iterationInTest; // 0..VU수-1 (vu.idInTest는 send 시나리오 VU와 섞여 비연속)
  const from = vu * SPV;
  const to = Math.min(CONNS, from + SPV);
  const endAt = data.t0 + (CONNECT_S + DURATION_S + DRAIN_S) * 1000;
  const list = [];
  // 연결을 연결 구간 앞쪽 2/3에 고르게 퍼뜨린다 (티켓 발급이 몰리지 않게)
  const spread = (CONNECT_S * 1000 * 2) / 3;
  for (let i = from; i < to; i++) {
    const delay = data.t0 + (spread * i) / CONNS - Date.now();
    setTimeout(
      () => {
        const st = openReceiver(users[i], data.runId, {
          onClose: (s) => missingAtEnd.add(s.missingCount()),
        });
        if (st) list.push(st);
      },
      Math.max(0, delay),
    );
  }
  setTimeout(() => list.forEach((s) => s.close()), Math.max(0, endAt - Date.now()));
}

export function send(data) {
  const k = exec.scenario.iterationInTest;
  const u = users[SENDERS[k % SENDERS.length]];
  sendMessage(u, data.runId, TARGET === 'general' ? u.generalId : u.fanId);
}

export function handleSummary(data) {
  const s = summarize(data, {
    runId: data.setup_data ? data.setup_data.runId : null,
    config: { CONNS, RATE, DURATION_S, CONNECT_S, DRAIN_S, SPV, senders: SENDERS.length },
    missingAtEnd: data.metrics.deliveries_missing_at_end
      ? data.metrics.deliveries_missing_at_end.values.count
      : 0,
  });
  // 연결 실패만큼 기대 건수 보정 (실패한 사람의 몫은 원래 못 받는다). 정확한 값은 missingAtEnd·gap으로 본다
  const text = JSON.stringify(s, null, 2);
  return {
    stdout: `\n${text}\n`,
    [__ENV.OUT || '/out/ws-fanout.json']: JSON.stringify(
      { summary: s, metrics: data.metrics },
      null,
      2,
    ),
  };
}
