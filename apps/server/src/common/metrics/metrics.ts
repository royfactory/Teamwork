import { timingSafeEqual, createHash } from 'node:crypto';

/**
 * Prometheus 텍스트 형식 메트릭 (09 §5). 의존성을 늘리지 않으려고 카운터·게이지·히스토그램만 직접 구현한다.
 * 프로세스(역할)마다 레지스트리 하나. p95는 Prometheus에서 `histogram_quantile(0.95, …)`로 계산한다
 */
type Labels = Record<string, string | number>;

const keyOf = (labels: Labels) =>
  Object.keys(labels)
    .sort()
    .map(
      (k) =>
        `${k}="${String(labels[k]).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`,
    )
    .join(',');

interface Metric {
  name: string;
  help: string;
  type: 'counter' | 'gauge' | 'histogram';
  render(): Promise<string[]> | string[];
}

export class Counter implements Metric {
  readonly type = 'counter' as const;
  private readonly values = new Map<string, number>();
  constructor(
    readonly name: string,
    readonly help: string,
  ) {}
  inc(labels: Labels = {}, n = 1) {
    const k = keyOf(labels);
    this.values.set(k, (this.values.get(k) ?? 0) + n);
  }
  get(labels: Labels = {}) {
    return this.values.get(keyOf(labels)) ?? 0;
  }
  render() {
    return [...this.values].map(([k, v]) => `${this.name}${k ? `{${k}}` : ''} ${v}`);
  }
}

/** 값은 직접 넣거나(set) 긁을 때 계산한다(collect) */
export class Gauge implements Metric {
  readonly type = 'gauge' as const;
  private readonly values = new Map<string, number>();
  constructor(
    readonly name: string,
    readonly help: string,
    private readonly collect?: () => Promise<Array<[Labels, number]>> | Array<[Labels, number]>,
  ) {}
  set(labels: Labels, v: number) {
    this.values.set(keyOf(labels), v);
  }
  async render() {
    if (this.collect) {
      this.values.clear();
      for (const [l, v] of await this.collect()) this.values.set(keyOf(l), v);
    }
    return [...this.values].map(([k, v]) => `${this.name}${k ? `{${k}}` : ''} ${v}`);
  }
}

export const LATENCY_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2.5, 5, 10];

export class Histogram implements Metric {
  readonly type = 'histogram' as const;
  private readonly series = new Map<string, { counts: number[]; sum: number; count: number }>();
  constructor(
    readonly name: string,
    readonly help: string,
    private readonly buckets: number[] = LATENCY_BUCKETS,
  ) {}
  observe(labels: Labels, seconds: number) {
    const k = keyOf(labels);
    let s = this.series.get(k);
    if (!s) this.series.set(k, (s = { counts: this.buckets.map(() => 0), sum: 0, count: 0 }));
    this.buckets.forEach((b, i) => {
      if (seconds <= b) s.counts[i]! += 1;
    });
    s.sum += seconds;
    s.count += 1;
  }
  count(labels: Labels = {}) {
    return this.series.get(keyOf(labels))?.count ?? 0;
  }
  render() {
    const out: string[] = [];
    for (const [k, s] of this.series) {
      const sep = k ? `${k},` : '';
      this.buckets.forEach((b, i) =>
        out.push(`${this.name}_bucket{${sep}le="${b}"} ${s.counts[i]}`),
      );
      out.push(`${this.name}_bucket{${sep}le="+Inf"} ${s.count}`);
      out.push(`${this.name}_sum${k ? `{${k}}` : ''} ${s.sum}`);
      out.push(`${this.name}_count${k ? `{${k}}` : ''} ${s.count}`);
    }
    return out;
  }
}

export class Registry {
  private readonly metrics = new Map<string, Metric>();
  register<M extends Metric>(m: M): M {
    const existing = this.metrics.get(m.name);
    if (existing) return existing as M;
    this.metrics.set(m.name, m);
    return m;
  }
  /** 같은 이름의 수집 게이지를 바꿔 끼운다 (역할 시작 때, 테스트에서 다시 만들 때) */
  replace<M extends Metric>(m: M): M {
    this.metrics.set(m.name, m);
    return m;
  }
  async render(): Promise<string> {
    const lines: string[] = [];
    for (const m of this.metrics.values()) {
      let body: string[];
      try {
        body = await m.render();
      } catch {
        continue; // 수집 실패(DB 끊김 등)는 그 메트릭만 빠진다
      }
      lines.push(`# HELP ${m.name} ${m.help}`, `# TYPE ${m.name} ${m.type}`, ...body);
    }
    return `${lines.join('\n')}\n`;
  }
}

/** 프로세스 하나에 하나 */
export const registry = new Registry();

// ── 공통 메트릭 (모든 역할) ─────────────────────────
export const httpRequests = registry.register(
  new Counter('weave_http_requests_total', 'HTTP 요청 수 (method, route, status)'),
);
export const httpDuration = registry.register(
  new Histogram('weave_http_request_duration_seconds', 'HTTP 응답 시간 (method, route)'),
);
export const eventPublishDuration = registry.register(
  new Histogram(
    'weave_event_publish_duration_seconds',
    '이벤트 커밋 → Redis PUBLISH 완료까지 걸린 시간',
  ),
);
export const eventPublishFailures = registry.register(
  new Counter('weave_event_publish_failures_total', 'PUBLISH 실패 (Worker 재발행이 메운다)'),
);
export const eventsRepublished = registry.register(
  new Counter('weave_events_republished_total', 'PUBLISH가 빠져 Worker가 다시 보낸 이벤트 수'),
);
// Gateway
export const wsConnectionsOpened = registry.register(
  new Counter('weave_ws_connections_opened_total', '열린 WebSocket 연결 수'),
);
export const wsConnectionsClosed = registry.register(
  new Counter(
    'weave_ws_connections_closed_total',
    '닫힌 WebSocket 연결 수 (reason: normal·going_away·restart·app_4xxx·other)',
  ),
);
export const wsUpgradesRejected = registry.register(
  new Counter('weave_ws_upgrades_rejected_total', '거절한 WebSocket 업그레이드 (status)'),
);
export const cursorsAhead = registry.register(
  new Counter(
    'weave_cursor_ahead_total',
    '서버 seq보다 앞선 클라이언트 커서 → resync (path=ws|sync). 0이 아니면 DB 복구·장애 조치로 seq가 되감긴 것',
  ),
);
// Worker
export const jobsProcessed = registry.register(
  new Counter('weave_jobs_processed_total', '처리한 작업 수 (kind)'),
);
export const jobsFailed = registry.register(
  new Counter('weave_jobs_failed_total', '실패한 작업 시도 수 (kind, dead=true면 포기)'),
);
export const jobDuration = registry.register(
  new Histogram(
    'weave_job_duration_seconds',
    '작업 처리 시간 (kind)',
    [0.01, 0.05, 0.1, 0.5, 1, 2.5, 5, 10, 30, 60],
  ),
);
export const cronFailures = registry.register(
  new Counter('weave_cron_failures_total', '주기 작업 실패 수 (task)'),
);
export const retentionPurged = registry.register(
  new Counter(
    'weave_retention_purged_total',
    '보관 기간 정리로 지운 수 (kind: message_body, message_file, push_job, invite, invite_link, session, auth_token)',
  ),
);

/**
 * `/metrics` 접근 제한 (09 §5): `Authorization: Bearer <WEAVE_METRICS_TOKEN>`만 통과.
 * 토큰을 설정하지 않으면 끈다(항상 false → 404). 길이가 달라도 비교 시간이 같도록 해시를 비교한다
 */
export function metricsAuthorized(header: string | undefined, token: string | undefined): boolean {
  if (!token || !header?.startsWith('Bearer ')) return false;
  const a = createHash('sha256').update(header.slice(7)).digest();
  const b = createHash('sha256').update(token).digest();
  return timingSafeEqual(a, b);
}

export const METRICS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8';
