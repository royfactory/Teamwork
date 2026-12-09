/* global __ENV, open */ // k6 런타임 전역
// 세아위브 k6 공용 코드: 사용자 목록, WS 수신기(지연·유실·중복·순서 측정), REST 전송
// 02 §4: WebSocket 2,000 연결, 초당 50 메시지, 전달 지연 p95 ≤ 300ms
import http from 'k6/http';
import { SharedArray } from 'k6/data';
import { Counter, Trend } from 'k6/metrics';
import { WebSocket } from 'k6/websockets';

export const API = __ENV.API || 'http://localhost:4100/api/v1';
export const WS_URL = __ENV.WS_URL || 'ws://localhost:4101/ws';
export const ORIGIN = __ENV.ORIGIN || 'http://localhost:5173';
export const USERS_FILE = __ENV.USERS_FILE || '/data/users.json';
/** 'fan': 50명 채널(fan-XX) · 'general': 500명 #general */
export const TARGET = __ENV.TARGET || 'fan';
export const MEMBERS = TARGET === 'general' ? 500 : 50;

export const users = new SharedArray('users', () => JSON.parse(open(USERS_FILE)).users);

export const m = {
  // 전송 → 수신 지연 (보낸 쪽 POST 직전 Date.now() → 받는 쪽 이벤트 수신 시각). 같은 머신이라 시계 차이 없음
  delivery: new Trend('delivery_ms', true),
  wsConnectMs: new Trend('ws_connect_ready_ms', true),
  wsAttempt: new Counter('ws_attempts'),
  wsReady: new Counter('ws_ready'),
  wsFailed: new Counter('ws_failed'),
  wsUnexpectedClose: new Counter('ws_unexpected_close'),
  wsResync: new Counter('ws_resync_required'),
  wsErrorFrame: new Counter('ws_error_frames'),
  received: new Counter('deliveries_received'),
  unique: new Counter('deliveries_unique'),
  expected: new Counter('deliveries_expected'),
  dup: new Counter('deliveries_duplicate'),
  late: new Counter('deliveries_out_of_order'),
  gapOpened: new Counter('deliveries_gap_opened'),
  eventSeqViolation: new Counter('event_seq_violation'),
  sendOk: new Counter('send_ok'),
  sendRetried: new Counter('send_retried'),
  sendFailed: new Counter('send_failed'),
  ticketFailed: new Counter('ticket_failed'),
};

export function uuidv4() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  const h = '0123456789abcdef';
  let s = '';
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) s += '-';
    else if (i === 14) s += '4';
    else if (i === 19) s += h[8 + Math.floor(Math.random() * 4)];
    else s += h[Math.floor(Math.random() * 16)];
  }
  return s;
}

const auth = (u) => ({
  headers: {
    authorization: `Bearer ${u.token}`,
    'content-type': 'application/json',
    origin: ORIGIN,
  },
});

/**
 * 한 사용자의 WebSocket 수신기. 채널별 메시지 seq로 유실(구멍)·중복·순서 위반을, 워크스페이스별
 * 이벤트 seq로 이벤트 순서를 검사한다. 보낸 시각은 본문 "LT|<sentAtMs>|<runId>"에서 읽는다.
 * 각 수신기의 끝 상태(남은 구멍)는 stats()로 돌려준다
 */
export function openReceiver(u, runId, opts = {}) {
  const started = Date.now();
  m.wsAttempt.add(1);
  const t = http.post(`${API}/realtime/ticket`, null, {
    headers: { authorization: `Bearer ${u.token}`, origin: ORIGIN },
    tags: { name: 'ticket' },
  });
  if (t.status !== 200) {
    m.ticketFailed.add(1);
    m.wsFailed.add(1);
    return null;
  }
  const ticket = t.json('ticket');
  const ws = new WebSocket(`${WS_URL}?ticket=${ticket}`, null, { headers: { Origin: ORIGIN } });
  const st = {
    ws,
    ready: false,
    closing: false,
    // 채널별 마지막 메시지 seq + 아직 안 온 seq(구멍)
    last: {},
    missing: {},
    // 워크스페이스별 마지막 이벤트 seq
    evSeq: {},
  };
  ws.onmessage = (e) => {
    const now = Date.now();
    const f = JSON.parse(e.data);
    if (f.t === 'ping') return ws.send('{"t":"pong"}');
    if (f.t === 'hello')
      return ws.send(JSON.stringify({ t: 'subscribe', cursors: opts.cursors || {} }));
    if (f.t === 'ready') {
      st.ready = true;
      m.wsReady.add(1);
      m.wsConnectMs.add(now - started);
      return;
    }
    if (f.t === 'resync_required') return m.wsResync.add(1);
    if (f.t === 'error') return m.wsErrorFrame.add(1);
    if (f.t !== 'event') return;
    const prev = st.evSeq[f.wid] || 0;
    if (f.seq <= prev) m.eventSeqViolation.add(1);
    else st.evSeq[f.wid] = f.seq;
    if (f.type !== 'message.created') return;
    const msg = f.data.message;
    const text = msg.contentText || '';
    if (!text.startsWith('LT|')) return;
    const parts = text.split('|');
    if (parts[2] !== runId) return; // 이전 실행의 재전송 등
    m.received.add(1);
    const cid = msg.channelId;
    const seq = msg.seq;
    const last = st.last[cid];
    if (last === undefined || seq > last) {
      if (last !== undefined && seq > last + 1) {
        const miss = st.missing[cid] || (st.missing[cid] = {});
        for (let s = last + 1; s < seq; s++) miss[s] = true;
        m.gapOpened.add(1);
      }
      st.last[cid] = seq;
    } else if (st.missing[cid] && st.missing[cid][seq]) {
      delete st.missing[cid][seq];
      m.late.add(1);
    } else {
      m.dup.add(1);
      return;
    }
    m.unique.add(1);
    m.delivery.add(now - Number(parts[1]), opts.tags ? opts.tags() : undefined);
  };
  ws.onerror = () => {
    if (!st.ready) m.wsFailed.add(1);
  };
  ws.onclose = () => {
    if (!st.closing && st.ready) m.wsUnexpectedClose.add(1);
    if (opts.onClose) opts.onClose(st);
  };
  st.close = () => {
    st.closing = true;
    ws.close();
  };
  st.missingCount = () => {
    let n = 0;
    for (const cid in st.missing) n += Object.keys(st.missing[cid]).length;
    return n;
  };
  return st;
}

/** REST로 보낸다(쓰기는 REST). 5xx·네트워크 오류는 같은 clientMsgId로 3번까지 다시 보낸다 (MSG-01 멱등) */
export function sendMessage(u, runId, channelId) {
  const clientMsgId = uuidv4();
  for (let attempt = 0; attempt < 4; attempt++) {
    const sentAt = Date.now();
    const body = JSON.stringify({
      clientMsgId,
      contentJson: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: `LT|${sentAt}|${runId}|${u.i}` }] },
        ],
      },
    });
    const r = http.post(`${API}/workspaces/${u.wid}/channels/${channelId}/messages`, body, {
      ...auth(u),
      tags: { name: 'send' },
      timeout: '10s',
    });
    if (r.status === 201 || r.status === 200) {
      m.sendOk.add(1);
      // 수신 측 기대 건수: 채널 멤버 전원(보낸 사람 포함)이 연결돼 있다고 본다. 연결 성공률이 100%가 아니면 보정한다
      m.expected.add(MEMBERS);
      return r;
    }
    if (r.status !== 0 && r.status < 500 && r.status !== 429) break;
    m.sendRetried.add(1);
  }
  m.sendFailed.add(1);
  return null;
}

/** 보낼 사람: 모든 fan 채널에 고르게 퍼지게 고른다 (채널 40개 × perChannel명) */
export function pickSenders(perChannel) {
  const out = [];
  for (let k = 0; k < perChannel; k++)
    for (let c = 0; c < 40; c++) {
      const idx = Math.floor(c / 10) * 500 + (c % 10) * 50 + k; // 워크스페이스 w, fan f의 k번째 사용자
      if (idx < users.length) out.push(idx);
    }
  return out;
}

export function counterValue(data, name) {
  const x = data.metrics[name];
  return x ? x.values.count : 0;
}

/** handleSummary 공용: 핵심 수치를 짧은 텍스트와 JSON으로 */
export function summarize(data, extra = {}) {
  const d = data.metrics.delivery_ms ? data.metrics.delivery_ms.values : {};
  const send = data.metrics['http_req_duration{name:send}'];
  const c = (n) => counterValue(data, n);
  const attempts = c('ws_attempts');
  const out = {
    target: TARGET,
    connections: {
      attempts,
      ready: c('ws_ready'),
      failed: c('ws_failed'),
      unexpectedClose: c('ws_unexpected_close'),
      resync: c('ws_resync_required'),
      errorFrames: c('ws_error_frames'),
    },
    connectSuccessRate: attempts ? c('ws_ready') / attempts : 0,
    send: {
      ok: c('send_ok'),
      retried: c('send_retried'),
      failed: c('send_failed'),
      p95ms: send ? send.values['p(95)'] : null,
      ratePerSec: data.metrics.send_ok ? data.metrics.send_ok.values.rate : 0,
    },
    deliveries: {
      expected: c('deliveries_expected'),
      received: c('deliveries_received'),
      unique: c('deliveries_unique'),
      duplicate: c('deliveries_duplicate'),
      outOfOrder: c('deliveries_out_of_order'),
      gapOpened: c('deliveries_gap_opened'),
      eventSeqViolation: c('event_seq_violation'),
    },
    latencyMs: { p50: d.med, p95: d['p(95)'], p99: d['p(99)'], max: d.max, avg: d.avg },
    ...extra,
  };
  const exp = out.deliveries.expected;
  out.lossRate = exp ? Math.max(0, exp - out.deliveries.unique) / exp : null;
  return out;
}
