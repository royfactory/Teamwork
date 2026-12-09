// 카오스용 클라이언트 (부하 인스턴스 전용): 받는 사람 N명 + 보내는 사람 S명을 한 프로세스에서 돌린다.
// 웹 클라이언트처럼 끊기면 지수 백오프(1s → 30s, 지터)로 재연결하고 마지막 이벤트 seq 커서로 다시 구독한다(RT-03, RT-04).
// 전송은 REST, 실패하면 같은 clientMsgId로 계속 다시 보낸다(RT-05, MSG-01).
//
//   node tests/load/chaos/chaos-client.mjs [seconds=90] [receivers=200] [senders=20] [ratePerSec=10]
//   → 끝에 JSON: 재연결·resync 수, 채널 seq 기준 유실(끝까지 안 온 것)·중복·순서 위반, 전송 재시도(200/201), 지연
//
// 받는 사람은 users.json 앞쪽(워크스페이스 load-1: fan-01~04 채널), 보내는 사람도 그 채널 멤버라 기대 수신자를 정확히 안다.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const [SECS = 90, NRECV = 200, NSEND = 20, RATE = 10] = process.argv.slice(2).map(Number);
const API = process.env.WEAVE_LOAD_API ?? 'http://localhost:4100/api/v1';
const WS = process.env.WEAVE_LOAD_WS ?? 'ws://localhost:4101/ws';
const DRAIN_S = Number(process.env.DRAIN_S ?? 20);
const users = JSON.parse(
  readFileSync(process.env.USERS ?? '/tmp/weave-load/data/users.json', 'utf8'),
).users;
const runId = `chaos${Date.now()}`;
const recv = users.slice(0, NRECV);
// 보내는 사람: 받는 사람과 같은 fan 채널들에 고르게
const fanIds = [...new Set(recv.map((u) => u.fanId))];
const send = [];
for (let k = 0; send.length < NSEND; k++)
  for (const f of fanIds) {
    const u = recv.filter((x) => x.fanId === f)[k];
    if (u && send.length < NSEND) send.push(u);
  }
const membersOf = (cid) => recv.filter((u) => u.fanId === cid);

const stats = {
  runId,
  connects: 0,
  reconnects: 0,
  connectFailures: 0,
  resyncRequired: 0,
  closeCodes: {},
  dup: 0,
  outOfOrder: 0,
  eventSeqViolation: 0,
  send: { ok201: 0, ok200: 0, retries: 0, gaveUp: 0, errors: {} },
  latency: [],
};
const stopAt = Date.now() + SECS * 1000;
/** [보낸 시각, 지연] — 끝에 보낸 시각 5초 구간별 p50·max로 묶는다 */
const timeline = [];
let stopping = false;

// ── 받는 사람 ─────────────────────────────────────────
function receiver(u) {
  const st = { u, cursor: {}, last: {}, missing: {}, attempt: 0, ws: null, readyOnce: false };
  const connect = async () => {
    if (stopping) return;
    let ticket;
    try {
      const r = await fetch(`${API}/realtime/ticket`, {
        method: 'POST',
        headers: { authorization: `Bearer ${u.token}` },
      });
      if (r.status !== 200) throw new Error(`ticket ${r.status}`);
      ticket = (await r.json()).ticket;
    } catch {
      stats.connectFailures++;
      return retry();
    }
    const ws = new WebSocket(`${WS}?ticket=${ticket}`);
    st.ws = ws;
    let ready = false;
    ws.onmessage = (e) => {
      const f = JSON.parse(e.data);
      if (f.t === 'ping') return ws.send('{"t":"pong"}');
      if (f.t === 'hello') return ws.send(JSON.stringify({ t: 'subscribe', cursors: st.cursor }));
      if (f.t === 'ready') {
        ready = true;
        stats.connects++;
        if (st.readyOnce) stats.reconnects++;
        st.readyOnce = true;
        st.attempt = 0;
        for (const [w, s] of Object.entries(f.cursors))
          st.cursor[w] = Math.max(st.cursor[w] ?? 0, s);
        return;
      }
      if (f.t === 'resync_required') {
        stats.resyncRequired++;
        delete st.cursor[f.wid]; // 웹은 bootstrap을 다시 받는다 → 여기서는 현재 위치부터
        return;
      }
      if (f.t !== 'event') return;
      if (f.seq <= (st.cursor[f.wid] ?? -1) && st.cursor[f.wid] !== undefined)
        stats.eventSeqViolation++;
      st.cursor[f.wid] = Math.max(st.cursor[f.wid] ?? 0, f.seq);
      if (f.type !== 'message.created') return;
      const m = f.data.message;
      const parts = (m.contentText ?? '').split('|');
      if (parts[0] !== 'LT' || parts[2] !== runId) return;
      const cid = m.channelId;
      const last = st.last[cid];
      if (last === undefined || m.seq > last) {
        if (last !== undefined)
          for (let s = last + 1; s < m.seq; s++) (st.missing[cid] ??= new Set()).add(s);
        st.last[cid] = m.seq;
      } else if (st.missing[cid]?.has(m.seq)) {
        st.missing[cid].delete(m.seq);
        stats.outOfOrder++;
      } else {
        stats.dup++;
        return;
      }
      stats.latency.push(Date.now() - Number(parts[1]));
      timeline.push([Number(parts[1]), Date.now() - Number(parts[1])]);
    };
    // Node 내장 WebSocket은 연결 거부 때 error만 내고 close를 내지 않는다 → 둘 중 먼저 온 것 하나로 처리
    let ended = false;
    const end = (code) => {
      if (ended) return;
      ended = true;
      stats.closeCodes[code] = (stats.closeCodes[code] ?? 0) + 1;
      if (!ready) stats.connectFailures++;
      if (!stopping && code !== 4008 && code !== 4001) retry();
    };
    ws.onclose = (e) => end(e.code);
    ws.onerror = () => {
      end('error');
      try {
        ws.close();
      } catch {
        /* 이미 닫힘 */
      }
    };
  };
  const retry = () => {
    if (stopping) return;
    const base = Math.min(30_000, 1000 * 2 ** st.attempt++);
    setTimeout(connect, base / 2 + Math.random() * (base / 2)); // 지터
  };
  st.start = connect;
  return st;
}

// ── 보내는 사람 ───────────────────────────────────────
const sentMaxSeq = {}; // 채널별 서버가 준 가장 큰 seq
const firstSeq = {}; // 채널별 이번 실행 첫 seq
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function sendOne(u) {
  const clientMsgId = randomUUID();
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    if (attempt > 0) stats.send.retries++;
    try {
      const r = await fetch(`${API}/workspaces/${u.wid}/channels/${u.fanId}/messages`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${u.token}`,
          'content-type': 'application/json',
          origin: 'http://localhost:5173',
        },
        body: JSON.stringify({
          clientMsgId,
          contentJson: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: `LT|${started}|${runId}|${u.i}` }],
              },
            ],
          },
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (r.status === 201 || r.status === 200) {
        const m = await r.json();
        stats.send[r.status === 201 ? 'ok201' : 'ok200']++;
        sentMaxSeq[u.fanId] = Math.max(sentMaxSeq[u.fanId] ?? 0, m.seq);
        firstSeq[u.fanId] = Math.min(firstSeq[u.fanId] ?? Infinity, m.seq);
        return;
      }
      stats.send.errors[r.status] = (stats.send.errors[r.status] ?? 0) + 1;
      if (r.status < 500 && r.status !== 429) return void stats.send.gaveUp++;
    } catch (err) {
      const k = err.name ?? 'error';
      stats.send.errors[k] = (stats.send.errors[k] ?? 0) + 1;
    }
    if (Date.now() - started > 90_000) return void stats.send.gaveUp++;
    await sleep(Math.min(5000, 250 * 2 ** attempt));
  }
}

const rs = recv.map(receiver);
for (const [i, r] of rs.entries()) setTimeout(r.start, i * 10);
await sleep(Math.max(3000, rs.length * 10 + 2000));
console.error(
  `[${runId}] connected ${stats.connects}/${rs.length}, sending ${RATE}/s for ${SECS}s`,
);
const inflight = new Set();
let k = 0;
const tick = setInterval(() => {
  if (Date.now() > stopAt) return;
  const p = sendOne(send[k++ % send.length]);
  inflight.add(p);
  p.finally(() => inflight.delete(p));
}, 1000 / RATE);
const progress = setInterval(
  () =>
    console.error(
      `${new Date().toISOString().slice(11, 19)} [${Math.round((stopAt - Date.now()) / 1000)}s] ok=${stats.send.ok201 + stats.send.ok200} retries=${stats.send.retries} reconnects=${stats.reconnects} open=${rs.filter((r) => r.ws?.readyState === 1).length}`,
    ),
  5000,
);
await sleep(SECS * 1000);
clearInterval(tick);
await Promise.allSettled([...inflight]);
// 끝까지 오지 않은 것 = 그 채널에서 서버가 발급한 마지막 seq까지 중 못 받은 것
const deadline = Date.now() + DRAIN_S * 1000;
const missingNow = () => {
  let n = 0;
  for (const r of rs)
    for (const [cid, max] of Object.entries(sentMaxSeq)) {
      if (!membersOf(cid).includes(r.u)) continue;
      const last = r.last[cid] ?? firstSeq[cid] - 1;
      n += Math.max(0, max - last) + (r.missing[cid]?.size ?? 0);
      if (r.last[cid] === undefined) n += 0;
    }
  return n;
};
while (missingNow() > 0 && Date.now() < deadline) await sleep(500);
stopping = true;
clearInterval(progress);
const lat = stats.latency.sort((a, b) => a - b);
const q = (p) => lat[Math.min(lat.length - 1, Math.floor(lat.length * p))];
const expected = Object.entries(sentMaxSeq).reduce(
  (a, [cid, max]) => a + (max - firstSeq[cid] + 1) * membersOf(cid).length,
  0,
);
const out = {
  ...stats,
  latency: { n: lat.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: lat.at(-1) },
  expectedDeliveries: expected,
  missingAtEnd: missingNow(),
  openAtEnd: rs.filter((r) => r.ws?.readyState === 1).length,
  // 보낸 시각(전송 시작 기준 초) 5초 구간별 지연
  bySendTime: (() => {
    const t0 = Math.min(...timeline.map(([t]) => t));
    const b = {};
    for (const [t, l] of timeline) (b[Math.floor((t - t0) / 5000) * 5] ??= []).push(l);
    return Object.fromEntries(
      Object.entries(b).map(([k, v]) => {
        v.sort((x, y) => x - y);
        return [k, { n: v.length, p50: v[Math.floor(v.length / 2)], max: v.at(-1) }];
      }),
    );
  })(),
};
for (const r of rs) r.ws?.close();
console.log(JSON.stringify(out, null, 1));
process.exit(0);
