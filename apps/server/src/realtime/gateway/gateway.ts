import type { IncomingMessage, Server } from 'node:http';
import type { Socket } from 'node:net';
import { randomUUID } from 'node:crypto';
import { sessions, workspaceEventCounters, type Database } from '@weave/db';
import {
  ClientFrame,
  LIMITS,
  TIMINGS,
  type EphemeralPayload,
  type NotificationPayload,
  type PresenceState,
  type ServerFrame,
} from '@weave/shared';
import { and, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { WebSocket, WebSocketServer } from 'ws';
import { loggableError } from '../../common/errors/loggable.js';
import type { Logger } from '../../common/infra/logger.js';
import {
  cursorsAhead,
  wsConnectionsClosed,
  wsConnectionsOpened,
  wsUpgradesRejected,
} from '../../common/metrics/metrics.js';
import {
  liveConnections,
  PRESENCE_CHANNEL,
  readPresence,
  removeConnPresence,
  signalPresence,
  writeConnPresence,
  type ConnPresence,
} from '../presence/presence.js';
import {
  admitEvent,
  loadViewerScopes,
  MAX_REPLAY,
  readEvents,
  REPLAY_PAGE,
  replayStart,
  retentionLost,
  type WireEvent,
} from '../replay/replay.js';

interface Conn {
  id: string;
  ws: WebSocket;
  userId: string;
  sessionId: string;
  /** 워크스페이스별: 마지막으로 보낸 seq + 멤버인 대화방 */
  subs: Map<
    string,
    { cursor: number; channels: Set<string>; replaying: boolean; queue: WireEvent[] }
  >;
  alive: boolean;
  /** 프레임 처리 직렬화: subscribe가 겹쳐 재전송이 섞이지 않게 한다 */
  chain: Promise<void>;
  /** 최근 subscribe 시각 (빈도 제한) */
  subscribeTimes: number[];
  /** 프레임 종류별 최근 수신 시각 (typing, presence.watch 빈도 제한) */
  frameTimes: Map<string, number[]>;
  /** PRES-01 presence.watch로 구독 중인 사용자 */
  watching: Set<string>;
  /** PRES-01 이 연결의 프레즌스 항목 (Redis presence:conn:{uid}) */
  presence: ConnPresence;
}

/** member.deactivated / member.left면 빠진 사용자 ID */
export const removedUserId = (e: Pick<WireEvent, 'type' | 'data'>): string | undefined =>
  e.type === 'member.deactivated' || e.type === 'member.left'
    ? (e.data as { userId?: string } | null)?.userId
    : undefined;

/** 이 이벤트가 이 사용자를 워크스페이스에서 빼는가 (member.deactivated / member.left) */
export const removesMember = (userId: string, e: Pick<WireEvent, 'type' | 'data'>) =>
  removedUserId(e) === userId;

/** 워크스페이스 범위 ephemeral(입력 중) Pub/Sub 채널 */
export const ephemeralChannel = (wid: string) => `eph:${wid}`;
/** PRES-02 typing: **사용자당** 10초에 20번 (탭을 여러 개 열어도 합산) */
const TYPING_LIMIT: [number, number] = [20, 10_000];
/** PRES-02 같은 (사용자, 대화방, 스레드)의 입력 중은 이 간격 안에 한 번만 중계한다 (클라이언트는 3초 간격, 지터 허용) */
export const TYPING_COALESCE_MS = TIMINGS.typingSendIntervalMs - 500;
/** PRES-01 presence.watch: 사용자당 10초에 10번 */
const WATCH_LIMIT: [number, number] = [10, 10_000];
/**
 * 사용자당 동시 연결 상한. 넘으면 **가장 오래된 연결을 끊는다**(4008) — 새 탭·재접속이 거절되면 사용자가 복구할 방법이 없고,
 * 오래된 연결은 대개 닫힌 탭·잠든 기기다. 여러 게이트웨이에 걸친 연결도 Redis 프레즌스 항목으로 센다
 */
export const MAX_CONNECTIONS_PER_USER = 10;

export const GAP_WAIT_MS = 500;
/** 정렬기를 DB 카운터와 맞춰 보는 주기 (마지막 PUBLISH 유실의 안전망) */
export const CATCH_UP_INTERVAL_MS = 5_000;
/** DB 보충 한 번에 읽는 최대 이벤트 수 */
const FILL_MAX = 2_000;
/**
 * 연결당 subscribe 빈도 제한. 클라이언트는 새 워크스페이스 bootstrap을 받을 때 정당하게 다시 구독하므로
 * 1회로 막지 않고, 10초에 5회를 넘으면 error 프레임을 보내고 그 프레임은 무시한다
 */
export const SUBSCRIBE_LIMIT = 5;
export const SUBSCRIBE_WINDOW_MS = 10_000;
const SESSION_CHECK_CHUNK = 1000;

export interface GatewayOptions {
  db: Database;
  redis: Redis;
  /** PUBLISH 수신 전용 연결 (subscribe 모드) */
  subscriber: Redis;
  logger: Logger;
  allowedOrigins: string[];
  /** Origin 헤더가 없는 연결을 거절한다 (운영 기본값). 개발에서는 테스트 도구·스크립트 연결을 위해 허용 */
  requireOrigin?: boolean;
  heartbeatMs?: number;
  /** 종료할 때 1012를 보낸 뒤 클라이언트의 close 응답을 기다리는 시간. 넘으면 끊는다(terminate) */
  closeGraceMs?: number;
  /** 정렬기와 DB 카운터를 맞춰 보는 주기 (마지막 이벤트 PUBLISH를 놓쳤을 때의 안전망, §7.4) */
  catchUpIntervalMs?: number;
}

/**
 * 메트릭 라벨용 종료 코드 묶음 (09 §5). 클라이언트가 보낸 임의 코드(3000~4999)로 시계열이 늘어나지 않게 한다
 */
export function closeReasonBucket(
  code: number,
): 'normal' | 'going_away' | 'restart' | 'app_4xxx' | 'other' {
  if (code === 1000) return 'normal';
  if (code === 1001) return 'going_away';
  if (code === 1012) return 'restart';
  if (code >= 4000 && code <= 4999) return 'app_4xxx';
  return 'other';
}

/** 04 §7.7 배포·재시작: 클라이언트가 곧바로(백오프 없이, 지터만) 다시 붙으라는 종료 코드 */
export const CLOSE_SERVICE_RESTART = 1012;

/**
 * 04 §7 실시간 게이트웨이.
 * - 워크스페이스의 모든 기록 이벤트를 받아 seq 연속성을 직접 검사하고, 구멍은 DB events에서 보충한다 (§7.4)
 * - 연결마다 권한을 걸러서 seq 순서대로 보낸다
 * - 재연결하면 커서 이후 이벤트를 다시 보낸다 (§7.5)
 */
export class Gateway {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  private readonly conns = new Set<Conn>();
  /** 워크스페이스별 순서 정렬기 */
  private readonly seqs = new Map<
    string,
    {
      next: number;
      pending: Map<number, WireEvent>;
      timer?: NodeJS.Timeout;
      filling?: Promise<void>;
    }
  >();
  private heartbeat?: NodeJS.Timeout;
  private readonly heartbeatMs: number;
  private checkingSessions = false;
  /** PRES-01 사용자별 이 게이트웨이에서 presence를 구독 중인 연결 */
  private readonly watchers = new Map<string, Set<Conn>>();
  /** 마지막으로 보낸 사용자 상태 (바뀔 때만 보낸다) */
  private readonly lastPresence = new Map<string, PresenceState>();
  /** offline 유예(30초) 뒤 연결 항목을 지우는 타이머 */
  private readonly graceTimers = new Set<NodeJS.Timeout>();
  /** 사용자 단위 프레임 빈도 (typing, presence.watch) */
  private readonly userFrameTimes = new Map<string, number[]>();
  /** 입력 중 합치기: "{uid}:{cid}:{rootId}" → 마지막 중계 시각 */
  private readonly typingLast = new Map<string, number>();

  constructor(private readonly o: GatewayOptions) {
    this.heartbeatMs = o.heartbeatMs ?? TIMINGS.heartbeatIntervalMs;
  }

  async attach(server: Server): Promise<void> {
    server.on('upgrade', (req, socket, head) => {
      this.handleUpgrade(req, socket as Socket, head).catch((err) => {
        // 이 연결만 실패시킨다 (프로세스와 다른 연결에는 영향 없음)
        this.o.logger.error({ err: loggableError(err) }, 'ws upgrade failed');
        if (!socket.destroyed) {
          socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
          socket.destroy();
        }
      });
    });
    this.o.subscriber.on('pmessage', (_p, channel, raw) => {
      try {
        this.onRedis(channel, raw);
      } catch (err) {
        this.o.logger.error({ err: loggableError(err), channel }, 'bad redis message');
      }
    });
    await this.o.subscriber.psubscribe('ws:*', 'user:*', 'eph:*', PRESENCE_CHANNEL);
    // §7.4 구독 연결이 끊겼다 붙으면 그 사이 PUBLISH는 사라진다. 다음 이벤트가 구멍을 드러낼 때까지 기다리지 않고
    // 다시 구독이 끝난 뒤(같은 연결의 PING 응답 = 앞선 PSUBSCRIBE 처리 완료) DB 카운터와 맞춰 메운다.
    // 'ready'는 ioredis가 다시 PSUBSCRIBE를 보내기 **전에** 나오므로 한 틱 미룬다
    this.o.subscriber.on('ready', () => {
      setImmediate(() => {
        void this.o.subscriber
          .ping()
          .catch(() => {})
          .then(() => this.catchUpAll('resubscribed'));
      });
    });
    this.heartbeat = setInterval(() => this.beat(), this.heartbeatMs);
    this.catchUpTimer = setInterval(
      () => void this.catchUpAll('periodic'),
      this.o.catchUpIntervalMs ?? CATCH_UP_INTERVAL_MS,
    );
  }

  private catchUpTimer?: NodeJS.Timeout;

  private closing = false;

  /**
   * 09 §3 gateway 종료: 새 업그레이드는 503, 열린 연결은 1012(Service Restart)로 닫는다.
   * 클라이언트는 1012를 받으면 백오프 없이 짧은 지터 뒤 다른 게이트웨이로 다시 붙고, 커서로 빠진 이벤트를 받는다(§7.5).
   * close 응답을 closeGraceMs까지 기다리고 남은 연결은 끊는다 (그래야 server.close()가 끝난다)
   */
  async close(): Promise<void> {
    this.closing = true;
    clearInterval(this.heartbeat);
    clearInterval(this.catchUpTimer);
    const open = [...this.conns];
    const closed = Promise.all(
      open.map(
        (c) =>
          new Promise<void>((resolve) => {
            if (c.ws.readyState === WebSocket.CLOSED) return resolve();
            c.ws.once('close', () => resolve());
          }),
      ),
    );
    for (const c of open) c.ws.close(CLOSE_SERVICE_RESTART, 'restart');
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      closed,
      new Promise<void>((r) => {
        timer = setTimeout(r, this.o.closeGraceMs ?? 3_000);
      }),
    ]);
    clearTimeout(timer);
    for (const c of open) if (c.ws.readyState !== WebSocket.CLOSED) c.ws.terminate();
    for (const s of this.seqs.values()) clearTimeout(s.timer);
    for (const t of this.graceTimers) clearTimeout(t);
    await this.o.subscriber.punsubscribe().catch(() => {});
    this.o.logger.info({ connections: open.length }, 'gateway connections closed (1012)');
  }

  get connectionCount() {
    return this.conns.size;
  }

  // ── 연결 ─────────────────────────────────────────
  private async handleUpgrade(req: IncomingMessage, socket: Socket, head: Buffer) {
    const reject = (status: number) => {
      wsUpgradesRejected.inc({ status });
      const text = { 401: 'Unauthorized', 403: 'Forbidden', 503: 'Service Unavailable' }[status];
      socket.write(`HTTP/1.1 ${status} ${text ?? 'Forbidden'}\r\n\r\n`);
      socket.destroy();
    };
    // 종료 중: 이 인스턴스로는 받지 않는다 (클라이언트는 다시 시도해 다른 게이트웨이로 간다)
    if (this.closing) return reject(503);
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname !== '/ws') return reject(403);
    const origin = req.headers.origin;
    if (!origin ? this.o.requireOrigin : !this.o.allowedOrigins.includes(origin))
      return reject(403);
    const ticket = url.searchParams.get('ticket');
    const raw = ticket ? await this.o.redis.getdel(`ws-ticket:${ticket}`) : null;
    if (!raw) return reject(401);
    const auth = JSON.parse(raw) as { userId: string; sessionId: string };
    if (await this.o.redis.exists(`revoked:${auth.sessionId}`)) return reject(401);
    if (this.closing) return reject(503);
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      if (this.closing) {
        ws.close(CLOSE_SERVICE_RESTART, 'restart');
        return;
      }
      try {
        const conn = this.onConnection(ws, auth);
        // 위 확인과 등록 사이에 폐기됐을 수 있다 (그 사이의 session.revoked 신호는 이 연결이 못 받았다)
        this.checkSessions([conn]).catch((err) =>
          this.o.logger.error({ err: loggableError(err) }, 'session check failed'),
        );
      } catch (err) {
        this.o.logger.error({ err: loggableError(err) }, 'ws connection setup failed');
        ws.close(1011, 'internal error');
      }
    });
  }

  private onConnection(ws: WebSocket, auth: { userId: string; sessionId: string }): Conn {
    const conn: Conn = {
      id: randomUUID(),
      ws,
      userId: auth.userId,
      sessionId: auth.sessionId,
      subs: new Map(),
      alive: true,
      chain: Promise.resolve(),
      subscribeTimes: [],
      frameTimes: new Map(),
      watching: new Set(),
      presence: {
        clientType: 'unknown',
        state: 'active',
        focusWid: null,
        focusChannelId: null,
        lastActiveAt: Date.now(),
        seenAt: Date.now(),
      },
    };
    this.conns.add(conn);
    wsConnectionsOpened.inc();
    this.send(conn, { t: 'hello', connectionId: conn.id, heartbeatMs: this.heartbeatMs });
    ws.on('message', (data) => this.onFrame(conn, data.toString()));
    ws.on('close', (code) => {
      wsConnectionsClosed.inc({ reason: closeReasonBucket(code) });
      this.onClose(conn);
    });
    ws.on('error', () => ws.terminate());
    conn.presence.connectedAt = conn.presence.seenAt;
    this.touchPresence(conn, true);
    this.enforceConnectionLimit(conn).catch((err) =>
      this.o.logger.warn({ err: loggableError(err) }, 'connection limit check failed'),
    );
    return conn;
  }

  /** 사용자당 동시 연결이 상한을 넘으면 가장 오래된 것부터 끊는다 (다른 게이트웨이의 연결은 user:{uid} 신호로) */
  private async enforceConnectionLimit(conn: Conn) {
    await writeConnPresence(this.o.redis, conn.userId, conn.id, conn.presence);
    const live = (await liveConnections(this.o.redis, conn.userId)).sort(
      (a, b) => a.connectedAt - b.connectedAt || a.connId.localeCompare(b.connId),
    );
    const excess = live.length - MAX_CONNECTIONS_PER_USER;
    for (const old of live.slice(0, Math.max(0, excess))) {
      if (old.connId === conn.id) continue;
      const local = [...this.conns].find((c) => c.id === old.connId);
      if (local) local.ws.close(4008, 'too many connections');
      else
        await this.o.redis.publish(
          `user:${conn.userId}`,
          JSON.stringify({ type: 'conn.evict', connId: old.connId }),
        );
    }
  }

  /** PRES-01 연결 항목 기록 + (바뀌었을 수 있으면) 다른 게이트웨이에 알림 */
  private touchPresence(conn: Conn, signal: boolean) {
    conn.presence.seenAt = Date.now();
    void (async () => {
      await writeConnPresence(this.o.redis, conn.userId, conn.id, conn.presence);
      if (signal) await signalPresence(this.o.redis, conn.userId);
    })().catch((err) => this.o.logger.warn({ err: loggableError(err) }, 'presence write failed'));
  }

  /**
   * 끊긴 연결은 바로 지우지 않고 closedAt을 남긴다. 30초 안에 다시 붙으면 offline으로 바뀌지 않는다(PRES-01).
   * 유예가 지나면 항목을 지우고 알린다
   */
  private onClose(conn: Conn) {
    this.conns.delete(conn);
    for (const uid of conn.watching) this.unwatch(conn, uid);
    conn.presence.closedAt = Date.now();
    this.touchPresence(conn, false);
    const t = setTimeout(() => {
      this.graceTimers.delete(t);
      void (async () => {
        await removeConnPresence(this.o.redis, conn.userId, conn.id);
        await signalPresence(this.o.redis, conn.userId);
      })().catch(() => {});
    }, TIMINGS.presenceOfflineGraceMs + 500);
    this.graceTimers.add(t);
  }

  /** perUser면 그 사용자의 모든 연결을 합산한다 (이 게이트웨이 안에서) */
  private allow(
    conn: Conn,
    kind: string,
    [limit, windowMs]: [number, number],
    perUser = false,
  ): boolean {
    const now = Date.now();
    const store = perUser ? this.userFrameTimes : conn.frameTimes;
    const key = perUser ? `${conn.userId}:${kind}` : kind;
    const times = (store.get(key) ?? []).filter((t) => now - t < windowMs);
    if (times.length >= limit) {
      store.set(key, times);
      this.send(conn, {
        t: 'error',
        code: 'RATE_LIMITED',
        message: '요청이 너무 잦습니다',
        frame: kind,
      });
      return false;
    }
    times.push(now);
    store.set(key, times);
    return true;
  }

  /** pong은 바로 처리하고, subscribe는 연결별로 한 번에 하나씩(직렬) 처리한다 */
  private onFrame(conn: Conn, raw: string) {
    let frame: ClientFrame;
    try {
      frame = ClientFrame.parse(JSON.parse(raw));
    } catch {
      return this.send(conn, { t: 'error', code: 'BAD_FRAME', message: '알 수 없는 프레임입니다' });
    }
    if (frame.t === 'pong') {
      conn.alive = true;
      return;
    }
    if (frame.t === 'typing') return this.onTyping(conn, frame);
    if (frame.t === 'focus') return this.onFocus(conn, frame);
    if (frame.t === 'presence.watch') {
      if (!this.allow(conn, 'presence.watch', WATCH_LIMIT, true)) return;
      const ids = frame.userIds;
      conn.chain = conn.chain
        .then(() => this.onWatch(conn, ids))
        .catch((err: unknown) =>
          this.o.logger.error(
            { err: loggableError(err), userId: conn.userId },
            'presence watch failed',
          ),
        );
      return;
    }
    const now = Date.now();
    conn.subscribeTimes = conn.subscribeTimes.filter((t) => now - t < SUBSCRIBE_WINDOW_MS);
    if (conn.subscribeTimes.length >= SUBSCRIBE_LIMIT)
      return this.send(conn, {
        t: 'error',
        code: 'RATE_LIMITED',
        message: '구독 요청이 너무 잦습니다. 잠시 후 다시 시도하세요',
      });
    conn.subscribeTimes.push(now);
    const cursors = frame.cursors;
    conn.chain = conn.chain
      .then(() => this.subscribe(conn, cursors))
      .catch((err: unknown) => {
        this.o.logger.error(
          { err: loggableError(err), userId: conn.userId },
          'ws subscribe failed',
        );
        conn.ws.close(1011, 'internal error');
      });
  }

  /** PRES-02 입력 중: 그 대화방 멤버인 연결에만 중계한다 (다른 게이트웨이는 Redis eph:{wid}로) */
  private onTyping(
    conn: Conn,
    f: { wid: string; channelId: string; threadRootId?: string | null | undefined },
  ) {
    const sub = conn.subs.get(f.wid);
    if (!sub || !sub.channels.has(f.channelId)) return; // 멤버가 아닌 대화방은 조용히 무시
    const now = Date.now();
    const key = `${conn.userId}:${f.channelId}:${f.threadRootId ?? ''}`;
    // 같은 입력창의 신호는 합친다 (한도에도 세지 않는다)
    if (now - (this.typingLast.get(key) ?? 0) < TYPING_COALESCE_MS) return;
    if (!this.allow(conn, 'typing', TYPING_LIMIT, true)) return;
    this.typingLast.set(key, now);
    conn.presence.lastActiveAt = now;
    const data: EphemeralPayload<'typing'> = {
      channelId: f.channelId,
      threadRootId: f.threadRootId ?? null,
      userId: conn.userId,
    };
    void this.o.redis
      .publish(ephemeralChannel(f.wid), JSON.stringify({ type: 'typing', data }))
      .catch(() => {});
  }

  /** PRES-01 활동 상태. active면 마지막 활동 시각을 갱신한다 (10분 동안 없으면 away) */
  private onFocus(
    conn: Conn,
    f: {
      state: 'active' | 'idle' | 'hidden';
      wid?: string | null | undefined;
      channelId?: string | null | undefined;
      clientType?: 'web' | 'desktop' | undefined;
      notifyPermission?: 'granted' | 'denied' | 'default' | undefined;
    },
  ) {
    if (!this.allow(conn, 'focus', [30, 10_000])) return;
    conn.presence.state = f.state;
    if (f.clientType) conn.presence.clientType = f.clientType;
    if (f.notifyPermission) conn.presence.notifyPermission = f.notifyPermission;
    conn.presence.focusWid = f.wid ?? null;
    conn.presence.focusChannelId = f.channelId ?? null;
    if (f.state === 'active') conn.presence.lastActiveAt = Date.now();
    this.touchPresence(conn, true);
  }

  /**
   * PRES-01 화면에 보이는 사용자만 구독(전체 교체). 같은 워크스페이스에 있는 사람만 받아 준다.
   * 새로 들어온 사용자는 현재 상태를 바로 한 번 보낸다
   */
  private async onWatch(conn: Conn, userIds: string[]) {
    const wanted = [...new Set(userIds)].slice(0, LIMITS.presenceWatchMax);
    const allowed = wanted.length
      ? (
          await this.o.db.execute<{ user_id: string }>(sql`
            SELECT DISTINCT wm.user_id FROM workspace_members wm
             WHERE wm.status = 'active'
               AND wm.user_id IN (${sql.join(
                 wanted.map((u) => sql`${u}::uuid`),
                 sql`, `,
               )})
               AND wm.workspace_id IN (SELECT workspace_id FROM workspace_members
                                        WHERE user_id = ${conn.userId} AND status = 'active')`)
        ).rows.map((r) => r.user_id)
      : [];
    const next = new Set(allowed);
    for (const uid of conn.watching) if (!next.has(uid)) this.unwatch(conn, uid);
    const added = allowed.filter((u) => !conn.watching.has(u));
    for (const uid of added) {
      conn.watching.add(uid);
      const set = this.watchers.get(uid) ?? new Set<Conn>();
      set.add(conn);
      this.watchers.set(uid, set);
    }
    if (added.length === 0) return;
    const states = await readPresence(this.o.redis, added);
    for (const [uid, st] of states) {
      this.lastPresence.set(uid, st.presence);
      this.send(conn, {
        t: 'ephemeral',
        wid: null,
        type: 'presence',
        data: { userId: uid, presence: st.presence },
      });
    }
  }

  private unwatch(conn: Conn, uid: string) {
    conn.watching.delete(uid);
    const set = this.watchers.get(uid);
    if (!set) return;
    set.delete(conn);
    if (set.size === 0) {
      this.watchers.delete(uid);
      this.lastPresence.delete(uid);
    }
  }

  /** 구독 중인 사용자들의 상태를 다시 계산해 바뀐 것만 보낸다 */
  private async refreshPresence(uids: string[]) {
    const watched = uids.filter((u) => this.watchers.has(u));
    if (watched.length === 0) return;
    const states = await readPresence(this.o.redis, watched);
    for (const [uid, st] of states) {
      if (this.lastPresence.get(uid) === st.presence) continue;
      this.lastPresence.set(uid, st.presence);
      for (const c of this.watchers.get(uid) ?? [])
        this.send(c, {
          t: 'ephemeral',
          wid: null,
          type: 'presence',
          data: { userId: uid, presence: st.presence },
        });
    }
  }

  /** 참여 중인 모든 워크스페이스를 구독한다. 커서가 있으면 그 뒤 이벤트를 다시 보낸다 */
  private async subscribe(conn: Conn, cursors: Record<string, number>) {
    const scopes = await loadViewerScopes(this.o.db, conn.userId);
    const ready: Record<string, number> = {};
    for (const { wid, lastSeq, channels } of scopes) {
      const cursor = cursors[wid] ?? lastSeq;
      // 먼저 "재전송 중"으로 등록한다: 이후 도착하는 실시간 이벤트는 큐에 쌓이고, 재전송이 끝난 뒤 보낸다.
      // DB를 읽은 뒤 등록하기 전까지 지나간 이벤트도 놓치지 않도록 정렬기의 현재 위치까지 재전송한다.
      conn.subs.set(wid, { cursor, channels, replaying: true, queue: [] });
      const created = !this.seqs.has(wid);
      const s = this.sequencer(wid, lastSeq);
      // §7.4 정렬기가 없던 워크스페이스(재시작 직후 첫 구독): lastSeq를 읽은 뒤 정렬기를 만들기 전까지 PUBLISH된 이벤트는
      // 받을 곳이 없어 버려졌다. 정렬기를 만든 **뒤에** 카운터를 다시 읽어 그 사이를 DB에서 메운다(이후 PUBLISH는 정렬기가 받는다)
      if (created) await this.catchUp([wid], 'sequencer created');
      await this.replay(conn, wid, cursor, Math.max(lastSeq, s.next - 1));
      ready[wid] = conn.subs.get(wid)?.cursor ?? lastSeq;
    }
    this.send(conn, { t: 'ready', cursors: ready });
  }

  private async replay(conn: Conn, wid: string, cursor: number, upTo: number) {
    const sub = conn.subs.get(wid)!;
    const resync = () => {
      sub.replaying = false;
      sub.cursor = upTo;
      sub.queue = [];
      this.send(conn, { t: 'resync_required', wid });
    };
    const start = replayStart(cursor, upTo);
    // 따라잡을 양이 너무 많으면 전체 재로딩 (§7.5 4)
    if (start === 'resync') return resync();
    // 커서가 서버보다 앞섬 = DB 복구·장애 조치로 seq가 되감겼다 (09 §6.1). 그대로 두면 새 이벤트가 같은 seq를 다시 써서
    // 클라이언트가 중복으로 버린다 → 전체 재로딩
    if (start === 'ahead') {
      cursorsAhead.inc({ path: 'ws' });
      this.o.logger.warn(
        { wid, cursor, serverSeq: upTo, userId: conn.userId },
        'client cursor ahead of server (restore/failover?) → resync',
      );
      return resync();
    }
    if (start === 'replay') {
      let from = cursor;
      for (;;) {
        if (conn.ws.readyState !== WebSocket.OPEN) return;
        const rows = await readEvents(this.o.db, wid, from, upTo, REPLAY_PAGE);
        // 보관 기간(48시간)이 지나 앞부분이 없으면 전체 재로딩
        if (from === cursor && retentionLost(cursor, rows)) return resync();
        for (const e of rows) this.deliver(conn, e);
        if (rows.length < REPLAY_PAGE) break;
        from = rows.at(-1)!.seq;
      }
    }
    sub.replaying = false;
    const queued = sub.queue.splice(0);
    for (const e of queued) this.deliver(conn, e);
  }

  // ── 순서 정렬 · 구멍 보충 (§7.4) ───────────────────
  private sequencer(wid: string, lastSeq: number) {
    let s = this.seqs.get(wid);
    if (!s) {
      s = { next: lastSeq + 1, pending: new Map() };
      this.seqs.set(wid, s);
    }
    return s;
  }

  private onRedis(channel: string, raw: string) {
    if (channel === PRESENCE_CHANNEL) {
      void this.refreshPresence([raw]).catch(() => {});
      return;
    }
    if (channel.startsWith('eph:')) {
      const wid = channel.slice(4);
      const msg = JSON.parse(raw) as { type: 'typing'; data: EphemeralPayload<'typing'> };
      if (msg.type !== 'typing') return;
      for (const c of this.conns) {
        if (c.userId === msg.data.userId) continue;
        const sub = c.subs.get(wid);
        if (sub && sub.channels.has(msg.data.channelId))
          this.send(c, { t: 'ephemeral', wid, type: 'typing', data: msg.data });
      }
      return;
    }
    if (channel.startsWith('user:')) {
      const msg = JSON.parse(raw) as { type: string; sessionId?: string };
      // NOTI-04 Worker가 고른 연결 한 곳에 알림을 띄운다
      if (msg.type === 'notify') {
        const m = msg as { connId?: string; payload?: NotificationPayload };
        for (const c of this.conns)
          if (c.id === m.connId && m.payload)
            this.send(c, {
              t: 'ephemeral',
              wid: m.payload.wid,
              type: 'notification',
              data: m.payload,
            });
        return;
      }
      if (msg.type === 'conn.evict') {
        const id = (msg as { connId?: string }).connId;
        for (const c of this.conns) if (c.id === id) c.ws.close(4008, 'too many connections');
        return;
      }
      if (msg.type === 'session.revoked') {
        for (const c of this.conns)
          if (c.sessionId === msg.sessionId) c.ws.close(4001, 'session revoked');
      }
      return;
    }
    const e = JSON.parse(raw) as WireEvent;
    const s = this.seqs.get(e.wid);
    if (!s) return; // 이 Gateway에 해당 워크스페이스 연결이 없다
    if (e.seq < s.next) return; // 이미 보냄 (중복)
    s.pending.set(e.seq, e);
    this.drain(e.wid);
  }

  private drain(wid: string) {
    const s = this.seqs.get(wid)!;
    while (s.pending.has(s.next)) {
      const e = s.pending.get(s.next)!;
      s.pending.delete(s.next);
      s.next += 1;
      this.dispatch(e);
    }
    // §7.4 구멍 대기 타이머는 구멍을 **처음 본 때부터** 잰다. 이벤트가 올 때마다 다시 걸면 500ms보다 자주 오는
    // 바쁜 워크스페이스에서는 보충이 끝없이 미뤄진다(QA rt-chaos "PUBLISH 하나가 빠진"). 구멍이 메워지면 끈다
    if (s.pending.size === 0) {
      clearTimeout(s.timer);
      s.timer = undefined;
    } else if (!s.timer) {
      s.timer = setTimeout(() => {
        s.timer = undefined;
        void this.fillGap(wid);
      }, GAP_WAIT_MS);
    }
  }

  /** 500ms 기다려도 메워지지 않은 구멍은 DB에서 읽어 채운다 */
  private async fillGap(wid: string) {
    const s = this.seqs.get(wid);
    if (!s || s.pending.size === 0) return;
    await this.fillTo(wid, Math.min(...s.pending.keys()) - 1, 'gap');
  }

  /**
   * (next - 1, upTo] 구간을 DB에서 읽어 정렬기에 넣고 내보낸다. 같은 워크스페이스의 보충은 차례대로 한다.
   * DB에도 없는 seq(보관 기간 경과 등)는 건너뛴다
   */
  private async fillTo(wid: string, upTo: number, reason: string): Promise<void> {
    const s = this.seqs.get(wid);
    if (!s) return;
    while (s.filling) await s.filling;
    if (upTo < s.next) return;
    // OPS L6 메울 구간이 재전송 한도(1만 건)보다 크면 DB에서 읽지 않는다(메모리·DB 부하, 클라이언트도 어차피 못 따라간다).
    // 정렬기를 upTo 뒤로 옮기고 이 워크스페이스 구독자에게 resync_required를 보낸다 (재연결의 1만 건 규칙과 같다, §7.5 4)
    if (upTo - (s.next - 1) > MAX_REPLAY) {
      this.skipTo(wid, upTo, reason);
      return;
    }
    const target = upTo;
    // 한 번에 읽는 양을 제한한다 (긴 Redis 장애 뒤 등). 남은 것은 이어서 읽는다
    upTo = Math.min(upTo, s.next - 1 + FILL_MAX);
    s.filling = (async () => {
      const from = s.next - 1;
      const rows = await readEvents(this.o.db, wid, from, upTo, upTo - from);
      for (const e of rows) if (e.seq >= s.next) s.pending.set(e.seq, e);
      if (!s.pending.has(s.next)) {
        const known = [...s.pending.keys()];
        // 구간 안의 seq가 DB에 하나도 없으면 upTo 다음으로 넘어간다
        s.next = known.length ? Math.min(...known) : Math.max(s.next, upTo + 1);
      }
      if (rows.length > 0)
        this.o.logger.warn({ wid, filled: rows.length, reason }, 'gateway filled events from db');
    })()
      .catch((err) => this.o.logger.error({ err: loggableError(err), wid }, 'gap fill failed'))
      .finally(() => {
        s.filling = undefined;
        this.drain(wid);
      });
    await s.filling;
    if (target > upTo && s.next > upTo) await this.fillTo(wid, target, reason);
  }

  /** 정렬기를 upTo 다음으로 옮기고, 그 구간을 받지 못한 구독자(커서 < upTo)에게 resync를 요구한다 (구간을 메우지 않는다) */
  private skipTo(wid: string, upTo: number, reason: string) {
    const s = this.seqs.get(wid);
    if (!s) return;
    const skipped = upTo - (s.next - 1);
    for (const k of [...s.pending.keys()]) if (k <= upTo) s.pending.delete(k);
    s.next = upTo + 1;
    let n = 0;
    for (const conn of this.conns) {
      const sub = conn.subs.get(wid);
      // 이미 그 구간 뒤에 있는 구독자(건너뛴 뒤 bootstrap 커서로 붙은 연결 등)는 빠진 것이 없다
      if (!sub || sub.cursor >= upTo) continue;
      sub.cursor = upTo;
      sub.replaying = false;
      sub.queue = [];
      this.send(conn, { t: 'resync_required', wid });
      n++;
    }
    this.o.logger.warn(
      { wid, skipped, upTo, subscribers: n, reason },
      'gateway gap too large, resync subscribers',
    );
    this.drain(wid);
  }

  /** 정렬기 위치가 DB 카운터보다 뒤인 워크스페이스를 메운다 (구독 재연결, 정렬기 생성, 주기 안전망) */
  private async catchUp(
    wids: string[],
    reason: string,
    opts: { settle?: boolean } = {},
  ): Promise<void> {
    if (wids.length === 0) return;
    const rows = await this.o.db
      .select({ wid: workspaceEventCounters.workspaceId, lastSeq: workspaceEventCounters.lastSeq })
      .from(workspaceEventCounters)
      .where(inArray(workspaceEventCounters.workspaceId, wids));
    let behind = rows.filter(({ wid, lastSeq }) => {
      const s = this.seqs.get(wid);
      return !!s && Number(lastSeq) >= s.next;
    });
    // 주기 확인은 방금 커밋돼 PUBLISH가 오는 중인 이벤트와 구분하려고 잠깐 기다렸다 다시 본다
    if (opts.settle && behind.length > 0) {
      await new Promise((r) => setTimeout(r, GAP_WAIT_MS));
      behind = behind.filter(
        ({ wid, lastSeq }) => Number(lastSeq) >= (this.seqs.get(wid)?.next ?? Infinity),
      );
    }
    await Promise.all(behind.map(({ wid, lastSeq }) => this.fillTo(wid, Number(lastSeq), reason)));
  }

  private async catchUpAll(reason: string) {
    if (this.closing) return;
    // 구독자가 있는 워크스페이스만 (정렬기는 남아 있어도 연결이 없으면 보낼 곳이 없다)
    const wids = [...this.seqs.keys()].filter((w) => [...this.conns].some((c) => c.subs.has(w)));
    await this.catchUp(wids, reason, { settle: reason === 'periodic' }).catch((err: unknown) =>
      this.o.logger.warn({ err: loggableError(err), reason }, 'gateway catch-up failed'),
    );
  }

  // ── 전달 (권한 필터) ─────────────────────────────────
  private dispatch(e: WireEvent) {
    for (const conn of this.conns) {
      const sub = conn.subs.get(e.wid);
      if (!sub) continue;
      if (sub.replaying) sub.queue.push(e);
      else this.deliver(conn, e);
    }
  }

  private deliver(conn: Conn, e: WireEvent) {
    const sub = conn.subs.get(e.wid);
    if (!sub || e.seq <= sub.cursor) return;
    // 권한 필터는 REST 폴백(GET /sync)과 같은 규칙이다 (realtime/replay)
    const allowed = admitEvent(conn.userId, sub.channels, e);
    sub.cursor = e.seq;
    if (allowed)
      this.send(conn, { t: 'event', wid: e.wid, seq: e.seq, type: e.type, data: e.data });
    // ADM-02 / WS-06: 비활성화되거나 나간 사람의 연결은 이 이벤트까지 받은 뒤 그 워크스페이스 구독을 즉시 뺀다.
    // 연결은 닫지 않는다(다른 워크스페이스는 계속 받는다). 이 이벤트가 클라이언트에게 "워크스페이스에서 빠짐" 신호다 (08 D-ADM02)
    if (removesMember(conn.userId, e)) conn.subs.delete(e.wid);
    // PRES-01 ADM-02: 빠진 사람과 더는 워크스페이스를 함께 쓰지 않으면 프레즌스 구독도 정리한다 (양방향:
    // 빠진 사람이 보던 동료, 동료가 보던 빠진 사람). onWatch가 현재 멤버십으로 다시 걸러 남은 목록만 둔다
    const gone = removedUserId(e);
    if (gone && (conn.userId === gone || conn.watching.has(gone))) this.revalidateWatch(conn);
  }

  /** 현재 watching 목록을 지금 멤버십으로 다시 거른다 (빠진 항목만 해제, 새 항목은 없다) */
  private revalidateWatch(conn: Conn) {
    if (conn.watching.size === 0) return;
    const ids = [...conn.watching];
    conn.chain = conn.chain
      .then(() => this.onWatch(conn, ids))
      .catch((err: unknown) =>
        this.o.logger.error(
          { err: loggableError(err), userId: conn.userId },
          'presence revalidate failed',
        ),
      );
  }

  private send(conn: Conn, frame: ServerFrame) {
    if (conn.ws.readyState === WebSocket.OPEN) conn.ws.send(JSON.stringify(frame));
  }

  /** RT-06: 30초 간격 ping, 응답이 없으면 다음 주기에 끊는다. 같은 주기에 세션 폐기도 확인한다 (AUTH-05) */
  private beat() {
    for (const c of this.conns) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      this.send(c, { t: 'ping' });
      this.touchPresence(c, false); // 연결 항목 연장 (TTL 90초)
    }
    // 오래된 빈도 기록 정리
    const now = Date.now();
    for (const [k, t] of this.typingLast) if (now - t > 10_000) this.typingLast.delete(k);
    for (const [k, ts] of this.userFrameTimes)
      if (ts.every((t) => now - t > 10_000)) this.userFrameTimes.delete(k);
    // 시간이 지나 바뀌는 상태(10분 무활동 → away, 유예 지난 offline)를 구독자에게 알린다
    void this.refreshPresence([...this.watchers.keys()]).catch(() => {});
    if (!this.checkingSessions && this.conns.size > 0) {
      this.checkingSessions = true;
      this.checkSessions([...this.conns])
        .catch((err) => this.o.logger.error({ err: loggableError(err) }, 'session check failed'))
        .finally(() => {
          this.checkingSessions = false;
        });
    }
  }

  /**
   * AUTH-05 보강: session.revoked 신호를 놓쳐도(구독 끊김, 등록 직전 폐기) 연결을 끊는다.
   * Redis `revoked:{sid}`(15분)와 DB sessions(폐기·만료)를 한 번에(배치) 확인한다
   */
  private async checkSessions(conns: Conn[]): Promise<void> {
    const ids = [...new Set(conns.map((c) => c.sessionId))];
    if (ids.length === 0) return;
    const revoked = new Set<string>();
    const flags = await this.o.redis.mget(ids.map((id) => `revoked:${id}`));
    ids.forEach((id, i) => flags[i] && revoked.add(id));
    const rest = ids.filter((id) => !revoked.has(id));
    for (let i = 0; i < rest.length; i += SESSION_CHECK_CHUNK) {
      const chunk = rest.slice(i, i + SESSION_CHECK_CHUNK);
      const valid = await this.o.db
        .select({ id: sessions.id })
        .from(sessions)
        .where(
          and(
            inArray(sessions.id, chunk),
            isNull(sessions.revokedAt),
            gt(sessions.expiresAt, sql`now()`),
          ),
        );
      const ok = new Set(valid.map((v) => v.id));
      for (const id of chunk) if (!ok.has(id)) revoked.add(id);
    }
    for (const c of conns)
      if (revoked.has(c.sessionId) && c.ws.readyState === WebSocket.OPEN)
        c.ws.close(4001, 'session revoked');
  }
}
