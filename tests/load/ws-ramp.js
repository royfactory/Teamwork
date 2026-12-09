/* global __ENV */ // k6 런타임 전역
// 02 §4 램프업: 연결 500 → 1,000 → 2,000, 전송은 처음부터 초당 50건 고정. 지연이 어디서 오르기 시작하는지 본다
//
// docker run --rm --network host -v $PWD/tests/load:/scripts -v /tmp/weave-load/data:/data \
//   -v /tmp/weave-load/results:/out grafana/k6:latest run /scripts/ws-ramp.js
//
// 환경변수: STAGES("500,1000,2000") STAGE_S(150) CONNECT_S(30, 단계마다 새 연결을 퍼뜨리는 구간) RATE(50)
//          SENDERS_PER_CHANNEL(5) TARGET(fan|general) OUT
// - 받는 사람이 늘어날수록 전달 건수(=연결 수 × 50/40 채널...)가 비례해 는다. 사용자는 번호순으로 붙으므로
//   1단계(500)는 워크스페이스 load-1만, 2단계는 load-1·2, 3단계는 전체다. 보내는 사람은 처음부터 네 워크스페이스 전체
// - delivery_ms는 받은 시각 기준 단계 태그(stage=500|1000|2000, 연결 중이면 phase=connecting)로 나눠 본다
import exec from 'k6/execution';
import { setTimeout } from 'k6/timers';
import { users, openReceiver, sendMessage, pickSenders, summarize, TARGET } from './lib/weave.js';

const STAGES = (__ENV.STAGES || '500,1000,2000').split(',').map(Number);
const STAGE_S = Number(__ENV.STAGE_S || 150);
const CONNECT_S = Number(__ENV.CONNECT_S || 30);
const RATE = Number(__ENV.RATE || 50);
const SPV = 20;
const MAX = STAGES.at(-1);
const SENDERS = pickSenders(Number(__ENV.SENDERS_PER_CHANNEL || 5));
const TOTAL_S = STAGES.length * STAGE_S;

const stageAt = (t0, now) => {
  const k = Math.min(STAGES.length - 1, Math.floor((now - t0) / 1000 / STAGE_S));
  const inStage = (now - t0) / 1000 - k * STAGE_S;
  return { stage: String(STAGES[k]), phase: inStage < CONNECT_S ? 'connecting' : 'steady' };
};

const thresholds = { delivery_ms: ['p(95)<=300'] };
for (const s of STAGES) {
  thresholds[`delivery_ms{stage:${s},phase:steady}`] = ['p(95)<=300'];
  thresholds[`delivery_ms{stage:${s},phase:connecting}`] = ['p(95)<=300'];
}

export const options = {
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max', 'count'],
  scenarios: {
    sockets: {
      executor: 'per-vu-iterations',
      exec: 'sockets',
      vus: Math.ceil(MAX / SPV),
      iterations: 1,
      maxDuration: `${TOTAL_S + 60}s`,
    },
    send: {
      executor: 'constant-arrival-rate',
      exec: 'send',
      rate: RATE,
      timeUnit: '1s',
      duration: `${TOTAL_S - CONNECT_S}s`,
      startTime: `${CONNECT_S}s`,
      preAllocatedVUs: Math.max(20, RATE),
      maxVUs: RATE * 6,
    },
  },
  thresholds,
};

export function setup() {
  return { t0: Date.now(), runId: __ENV.RUN_ID || `ramp${Date.now()}` };
}

export function sockets(data) {
  const vu = exec.scenario.iterationInTest; // 0..VU수-1 (vu.idInTest는 send 시나리오 VU와 섞여 비연속)
  const list = [];
  for (let i = vu * SPV; i < Math.min(MAX, (vu + 1) * SPV); i++) {
    const k = STAGES.findIndex((s) => i < s);
    const lo = k === 0 ? 0 : STAGES[k - 1];
    const at = data.t0 + (k * STAGE_S + (((i - lo) / (STAGES[k] - lo)) * CONNECT_S * 2) / 3) * 1000;
    setTimeout(
      () => {
        const st = openReceiver(users[i], data.runId, { tags: () => stageAt(data.t0, Date.now()) });
        if (st) list.push(st);
      },
      Math.max(0, at - Date.now()),
    );
  }
  setTimeout(
    () => list.forEach((s) => s.close()),
    Math.max(0, data.t0 + TOTAL_S * 1000 + 10_000 - Date.now()),
  );
}

export function send(data) {
  const k = exec.scenario.iterationInTest;
  const u = users[SENDERS[k % SENDERS.length]];
  sendMessage(u, data.runId, TARGET === 'general' ? u.generalId : u.fanId);
}

export function handleSummary(data) {
  const perStage = {};
  for (const s of STAGES)
    for (const phase of ['connecting', 'steady']) {
      const x = data.metrics[`delivery_ms{stage:${s},phase:${phase}}`];
      if (x)
        perStage[`${s}/${phase}`] = {
          count: x.values.count,
          p50: x.values.med,
          p95: x.values['p(95)'],
          p99: x.values['p(99)'],
          max: x.values.max,
        };
    }
  const s = summarize(data, {
    runId: data.setup_data && data.setup_data.runId,
    perStage,
    config: { STAGES, STAGE_S, CONNECT_S, RATE },
  });
  delete s.lossRate; // 램프에서는 기대 건수가 연결 수에 따라 바뀐다 → 구멍(gapOpened)·중복으로 본다
  return {
    stdout: `\n${JSON.stringify(s, null, 2)}\n`,
    [__ENV.OUT || '/out/ws-ramp.json']: JSON.stringify(
      { summary: s, metrics: data.metrics },
      null,
      2,
    ),
  };
}
