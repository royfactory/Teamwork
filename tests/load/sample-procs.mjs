// 서버 프로세스 CPU·메모리 샘플링 (/proc, Linux). 부하 테스트와 같이 띄운다.
//
//   node tests/load/sample-procs.mjs <seconds> <out.json> api=<pid> gateway=<pid> worker=<pid> [docker:<container> ...]
//
// - CPU%는 샘플 구간(2초)의 utime+stime 변화량 / 경과 시간 (100% = 코어 1개). ps의 %CPU(수명 평균)와 다르다
// - RSS는 /proc/<pid>/status VmRSS
// - docker:<이름>은 컨테이너의 모든 프로세스 합계 (docker top으로 PID를 구한다). 공유 postgres는 개발 서버 부하도 포함된다
// - 시스템 전체 CPU 사용률(/proc/stat, 100% = 전 코어)과 추적하지 않은 프로세스 몫(untrackedCpuPct, 코어 %)도 남긴다
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { cpus } from 'node:os';

const [secs, out, ...targets] = process.argv.slice(2);
const INTERVAL = 2000;
const TICK = 100; // CLK_TCK
const procs = targets.map((t) => {
  if (t.startsWith('docker:')) return { name: t.slice(7), docker: t.slice(7) };
  const [name, pid] = t.split('=');
  return { name, pids: [Number(pid)] };
});

const cpuTicks = (pid) => {
  try {
    const f = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const rest = f.slice(f.lastIndexOf(')') + 2).split(' ');
    return Number(rest[11]) + Number(rest[12]);
  } catch {
    return null;
  }
};
const rssMb = (pid) => {
  try {
    const m = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'));
    return m ? Number(m[1]) / 1024 : 0;
  } catch {
    return 0;
  }
};
const dockerPids = (name) => {
  try {
    return execFileSync('docker', ['top', name, '-o', 'pid'], { encoding: 'utf8' })
      .trim()
      .split('\n')
      .slice(1)
      .map(Number);
  } catch {
    return [];
  }
};
const sysCpu = () => {
  const l = readFileSync('/proc/stat', 'utf8').split('\n')[0].split(/\s+/).slice(1).map(Number);
  const idle = l[3] + l[4];
  return { idle, total: l.reduce((a, b) => a + b, 0) };
};

const samples = [];
let prev = null;
const started = Date.now();
function sample() {
  const now = Date.now();
  const cur = { t: now, sys: sysCpu(), p: {} };
  for (const p of procs) {
    const pids = p.docker ? dockerPids(p.docker) : p.pids;
    const ticks = {};
    let rss = 0;
    for (const pid of pids) {
      const c = cpuTicks(pid);
      if (c !== null) ticks[pid] = c;
      rss += rssMb(pid);
    }
    cur.p[p.name] = { ticks, rss };
  }
  if (prev) {
    const dt = (now - prev.t) / 1000;
    const row = { t: Math.round((now - started) / 1000) };
    const ds = cur.sys.total - prev.sys.total;
    row.systemCpuPct = ds ? (100 * (ds - (cur.sys.idle - prev.sys.idle))) / ds : 0;
    for (const p of procs) {
      let d = 0;
      for (const [pid, c] of Object.entries(cur.p[p.name].ticks)) {
        const before = prev.p[p.name].ticks[pid];
        if (before !== undefined) d += c - before;
      }
      row[`${p.name}.cpuPct`] = (100 * d) / TICK / dt;
      row[`${p.name}.rssMb`] = cur.p[p.name].rss;
    }
    // 추적하지 않은 프로세스(개발 서버, 다른 작업)가 쓴 CPU (코어 % 단위, 100 = 코어 1개)
    const tracked = procs.reduce((a, p) => a + row[`${p.name}.cpuPct`], 0);
    row.untrackedCpuPct = Math.max(0, row.systemCpuPct * cpus().length - tracked);
    samples.push(row);
  }
  prev = cur;
}

function finish() {
  const keys = samples.length ? Object.keys(samples[0]).filter((k) => k !== 't') : [];
  const stat = {};
  for (const k of keys) {
    const v = samples.map((s) => s[k]).sort((a, b) => a - b);
    stat[k] = {
      avg: +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(1),
      p95: +v[Math.floor(v.length * 0.95)].toFixed(1),
      max: +v.at(-1).toFixed(1),
    };
  }
  writeFileSync(out, JSON.stringify({ intervalMs: INTERVAL, stat, samples }, null, 1));
  console.log(JSON.stringify(stat, null, 1));
  process.exit(0);
}
process.on('SIGTERM', finish);
process.on('SIGINT', finish);
sample();
setInterval(sample, INTERVAL);
setTimeout(finish, Number(secs) * 1000);
