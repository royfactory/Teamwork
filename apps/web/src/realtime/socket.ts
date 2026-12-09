import {
  TIMINGS,
  formatSyncCursors,
  type WeaveEvent as WeaveEvent,
  type ClientFrame,
  type ServerFrame,
  type SyncResponse,
} from '@weave/shared';
import { create } from 'zustand';
import { api, setSession } from '../api/client';
import { setWatchListener, typingKey, usePresence, watchedUsers } from '../stores/presence';
import { refreshThreadUnread } from '../lib/threadUnread';
import { useRail } from '../stores/rail';
import { useSession } from '../stores/session';
import { useWorkspaces } from '../stores/workspace';
import { wsUrl } from '../lib/basePath';
import { clientType, notifyPermission, showNotification } from '../features/notifications/notifier';

// WebSocket 클라이언트 (04 §7, RT-01 ~ RT-06)
// - 연결은 하나. 참여한 모든 워크스페이스 이벤트를 받는다
// - 재연결은 지수 백오프(1s → 30s, 지터). 끊기면 "연결 중…" 배너 (RT-04)
// - 다시 연결되면 워크스페이스별 커서를 보내 놓친 이벤트를 받는다 (RT-03)
// - 아직 불러오지 않은 워크스페이스의 이벤트는 레일 요약(안 읽음 점·멘션 뱃지)에만 반영한다 (WS-02)

/** displaced: 사용자당 동시 연결 상한(10)을 넘어 서버가 이 연결을 끊었다(4008). 자동으로 다시 붙지 않는다 */
export type SocketStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'displaced';

/** 서버 종료 코드 (04 §7.2) */
export const CLOSE_SESSION_REVOKED = 4001;
export const CLOSE_TOO_MANY_CONNECTIONS = 4008;
export const useSocketStatus = create<{ status: SocketStatus; everOpened: boolean }>(() => ({
  status: 'idle',
  everOpened: false,
}));

const SUBSCRIBE_DEBOUNCE_MS = 300;
/** 게이트웨이 subscribe 한도 창(10초)의 절반쯤 기다렸다 다시 보낸다 */
const SUBSCRIBE_RETRY_MS = 5_000;
/** RT-03 WebSocket 연결이 이만큼 이어서 실패하면 GET /sync로 따라잡기 시작한다 */
export const SYNC_FALLBACK_AFTER_FAILURES = 3;
/**
 * RT-04 게이트웨이 재시작(배포·종료)은 1012 Service Restart로 닫힌다 (04 §7.7).
 * 백오프 없이 0~5초 랜덤 뒤 다시 붙고(접속이 한꺼번에 몰리지 않게), 연속 실패 수(attempt)에 넣지 않는다(/sync 폴백 제외).
 * 재시작 중에는 5초가 지나도 붙지 못했을 때만 "연결 중…" 배너를 보인다.
 * 1012가 연속 RESTART_MAX_CONSECUTIVE번을 넘으면(재시작이 아니라 계속 닫히는 것) 보통 백오프로 돌아간다
 */
export const CLOSE_SERVICE_RESTART = 1012;
export const RESTART_JITTER_MAX_MS = 5_000;
export const RESTART_BANNER_DELAY_MS = 5_000;
export const RESTART_MAX_CONSECUTIVE = 3;
/** RT-03 /sync 폴백 간격 (서버 한도 분당 120번보다 훨씬 적게) */
export const SYNC_POLL_MS = 15_000;
/** 한 번에 hasMore를 따라 이어 받는 최대 페이지 수 (나머지는 다음 차례에) */
const SYNC_MAX_PAGES = 10;

type Handlers = {
  onResync: (wid: string) => void;
  onOpen?: () => void;
  /** 안 불러온 워크스페이스의 레일 요약을 이벤트만으로 맞출 수 없을 때 (서버 요약을 다시 받는다) */
  onSummaryStale?: () => void;
  /**
   * 불러온 워크스페이스인데 `ready.cursors`에 없다 = 서버가 구독하지 않았다(끊긴 사이 비활성화·나감 등).
   * 셸이 bootstrap을 다시 받아 확인한다 (계약 변경 없이 클라이언트에서 메우는 보안 검토 보강)
   */
  onMissingWorkspaces?: (wids: string[]) => void;
};

class RealtimeSocket {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = true;
  private handlers: Handlers | null = null;
  private subTimer: ReturnType<typeof setTimeout> | undefined;
  private subRetried = false;
  /**
   * 연결 시도 세대. stop()·새 시도마다 올린다. 티켓을 기다리는 사이 stop()→start()가 오면
   * 앞 시도는 자기 세대가 아니므로 소켓을 만들지 않는다 (StrictMode 이중 effect에서 연결 2개가 새던 문제)
   */
  private gen = 0;
  /** 재연결 뒤 다시 보낼 마지막 focus (PRES-01) */
  private lastFocus: Extract<ClientFrame, { t: 'focus' }> | null = null;
  /** RT-03 /sync 폴백 타이머. WebSocket이 다시 열리면(ready) 멈춘다 */
  private syncTimer: ReturnType<typeof setTimeout> | undefined;
  private syncing = false;
  private syncActive = false;
  /** RT-04 ready 없이 이어진 1012 수 */
  private restarts = 0;
  /** RT-04 이 시각까지는 재연결 중이어도 배너 상태(reconnecting) 대신 connecting으로 둔다 */
  private quietUntil = 0;
  private quietTimer: ReturnType<typeof setTimeout> | undefined;

  start(handlers: Handlers) {
    this.handlers = handlers;
    if (!this.stopped) return;
    this.stopped = false;
    void this.connect();
  }

  stop() {
    this.stopped = true;
    this.gen += 1;
    clearTimeout(this.timer);
    clearTimeout(this.subTimer);
    this.stopSync();
    this.endQuiet();
    this.restarts = 0;
    this.ws?.close(1000);
    this.ws = null;
    useSocketStatus.setState({ status: 'idle' });
  }

  private send(f: ClientFrame) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(f));
  }

  /** PRES-02 입력 중 (호출하는 쪽이 3초 간격을 지킨다) */
  sendTyping(wid: string, channelId: string, threadRootId: string | null) {
    this.send({ t: 'typing', wid, channelId, threadRootId });
  }

  /** PRES-01 화면에 보이는 사용자 (전체 교체) */
  sendWatch(userIds: string[]) {
    this.send({ t: 'presence.watch', userIds: userIds.slice(0, 500) });
  }

  /** PRES-01 활동 상태와 지금 보는 대화방 */
  sendFocus(state: 'active' | 'idle' | 'hidden', wid: string | null, channelId: string | null) {
    // NOTI-04 서버가 알림을 보낼 한 연결을 고른다: 데스크톱 > 웹, 권한이 granted인 연결만
    const f = {
      t: 'focus' as const,
      state,
      wid,
      channelId,
      clientType: clientType(),
      notifyPermission: notifyPermission(),
    };
    const same =
      this.lastFocus &&
      this.lastFocus.state === state &&
      this.lastFocus.wid === wid &&
      this.lastFocus.channelId === channelId &&
      this.lastFocus.notifyPermission === f.notifyPermission;
    this.lastFocus = f;
    if (!same) this.send(f);
  }

  /** NOTI-04 알림 권한이 바뀌었을 때 같은 focus를 새 권한으로 다시 보낸다 */
  resendFocus() {
    const f = this.lastFocus;
    if (f) this.sendFocus(f.state, f.wid ?? null, f.channelId ?? null);
  }

  /** 4008로 끊긴 뒤 사용자가 [다시 연결]을 눌렀을 때 */
  reconnectManually() {
    if (!this.stopped || !this.handlers) return;
    this.stopped = false;
    this.attempt = 0;
    void this.connect();
  }

  /** 테스트용: 연결만 끊는다(재연결 로직은 그대로 동작) */
  dropForTest() {
    this.ws?.close();
  }

  /**
   * 새 워크스페이스를 불러왔을 때 커서를 다시 알린다.
   * 게이트웨이는 subscribe를 10초에 5번까지만 받으므로 짧은 시간에 여러 번 불려도 한 번만 보낸다
   */
  resubscribe(delayMs = SUBSCRIBE_DEBOUNCE_MS) {
    clearTimeout(this.subTimer);
    this.subTimer = setTimeout(() => {
      if (this.ws?.readyState === WebSocket.OPEN)
        this.ws.send(JSON.stringify({ t: 'subscribe', cursors: cursors() }));
    }, delayMs);
  }

  private async connect() {
    if (this.stopped) return;
    const gen = ++this.gen;
    this.setRetrying(this.attempt > 0);
    let ticket: string;
    try {
      ticket = (await api<{ ticket: string }>('POST', '/realtime/ticket')).ticket;
    } catch {
      if (gen !== this.gen) return;
      return this.scheduleReconnect();
    }
    if (this.stopped || gen !== this.gen) return; // 그사이 stop()이나 다른 시도가 있었다
    this.ws?.close(1000);
    const ws = new WebSocket(wsUrl(`ticket=${encodeURIComponent(ticket)}`));
    this.ws = ws;
    ws.onopen = () => {
      // 연속 실패 수(attempt)는 ready를 받았을 때만 0으로 돌린다. 열리자마자 끊기는 경우도 실패로 쳐야
      // 백오프가 늘고 /sync 폴백이 시작된다 (RT-03·RT-04, 티켓 요청이 몰려 429가 나던 문제)
      this.subRetried = false;
      clearTimeout(this.subTimer); // 연결 직후 subscribe에 함께 실린다
      ws.send(JSON.stringify({ t: 'subscribe', cursors: cursors() }));
    };
    ws.onmessage = (ev) => this.onFrame(JSON.parse(String(ev.data)) as ServerFrame);
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (ev.code === CLOSE_TOO_MANY_CONNECTIONS) {
        // 다른 창·기기 때문에 끊겼다. 자동으로 다시 붙으면 탭끼리 서로 끊는 루프가 되므로 사용자가 고를 때까지 기다린다
        this.stopped = true;
        clearTimeout(this.timer);
        this.stopSync();
        useSocketStatus.setState({ status: 'displaced' });
        return;
      }
      if (ev.code === CLOSE_SERVICE_RESTART && this.restarts < RESTART_MAX_CONSECUTIVE) {
        this.restarts += 1;
        this.scheduleRestartReconnect();
        return;
      }
      if (ev.code === CLOSE_SESSION_REVOKED) {
        // 세션이 폐기됨 (다른 기기에서 로그아웃 등)
        this.stop();
        setSession(null);
        return;
      }
      this.scheduleReconnect();
    };
  }

  private onFrame(f: ServerFrame) {
    const store = useWorkspaces.getState();
    switch (f.t) {
      case 'ping':
        this.ws?.send(JSON.stringify({ t: 'pong' }));
        break;
      case 'ephemeral': {
        const me = useSession.getState().me?.id;
        if (f.type === 'typing') {
          if (f.wid && f.data.userId !== me)
            usePresence
              .getState()
              .addTyping(typingKey(f.wid, f.data.channelId, f.data.threadRootId), f.data.userId);
        } else if (f.type === 'presence')
          usePresence.getState().setPresence(f.data.userId, f.data.presence);
        // NOTI-04 서버가 고른 한 연결에만 온다 → OS 알림
        else if (f.type === 'notification') showNotification(f.data);
        break;
      }
      case 'event': {
        const e = f as unknown as WeaveEvent;
        // 메시지를 보낸 사람은 더 이상 입력 중이 아니다
        if (e.type === 'message.created' && e.data.message.userId)
          usePresence
            .getState()
            .clearTyping(
              typingKey(e.wid, e.data.message.channelId, e.data.message.threadRootId),
              e.data.message.userId,
            );
        // AUTH-06·NOTI-05 내 프로필(아바타·방해금지)이 다른 기기에서 바뀌었다
        if (e.type === 'user.updated') {
          const cur = useSession.getState().me;
          if (cur && cur.id === e.data.user.id)
            useSession.setState({ me: { ...cur, ...e.data.user } });
        }
        // UX-07 다른 기기에서 화면 언어를 바꿨다 (워크스페이스마다 같은 값이 온다 → 덮어쓰기라 멱등).
        // 실제 전환(다시 불러오기)은 lib/languageSync.ts가 세션 변화를 보고 한다
        if (e.type === 'me.updated') {
          const cur = useSession.getState().me;
          if (cur && cur.locale !== e.data.locale)
            useSession.setState({ me: { ...cur, locale: e.data.locale } });
        }
        if (store.byWs[e.wid]) {
          store.apply(e);
          // 화면별 쿼리 캐시(관리자 멤버 목록 등)를 setQueryData로 고치는 구독자. 멱등은 구독자가 지킨다
          for (const l of eventListeners) l(e);
          // THR-04/05 다른 사람의 답글·내 팔로우 변화 → 사이드바 "스레드" 수를 다시 받는다
          const me = useSession.getState().me?.id;
          if (
            ((e.type === 'message.created' || e.type === 'message.deleted') &&
              e.data.message.threadRootId &&
              e.data.message.userId !== me) ||
            e.type === 'thread_follow.updated'
          )
            refreshThreadUnread(e.wid);
        } else if (useRail.getState().applyUnloaded(e, useSession.getState().me?.id)?.stale)
          this.handlers?.onSummaryStale?.();
        break;
      }
      case 'ready': {
        for (const [wid, seq] of Object.entries(f.cursors)) {
          if (store.byWs[wid]) store.setCursor(wid, seq);
          else useRail.getState().setCursor(wid, seq);
        }
        const missing = Object.keys(store.byWs).filter((wid) => !(wid in f.cursors));
        if (missing.length) this.handlers?.onMissingWorkspaces?.(missing);
        this.attempt = 0;
        this.restarts = 0;
        this.endQuiet();
        this.subRetried = false;
        this.stopSync(); // RT-03 이제 WebSocket으로 받는다
        // 연결이 바뀌면 서버의 구독·포커스 상태도 새로 시작한다 → 다시 알린다
        this.sendWatch(watchedUsers());
        if (this.lastFocus) this.send(this.lastFocus);
        useSocketStatus.setState({ status: 'open', everOpened: true });
        this.handlers?.onOpen?.();
        break;
      }
      case 'error':
        // backend 결정 (8)(9): subscribe의 RATE_LIMITED만 다시 보낸다(frame이 없으면 subscribe로 본다).
        // typing·focus 등 다른 프레임 오류(서버 구현 전 BAD_FRAME 포함)는 무시한다
        if (
          f.code === 'RATE_LIMITED' &&
          (!f.frame || f.frame === 'subscribe') &&
          !this.subRetried
        ) {
          this.subRetried = true;
          this.resubscribe(SUBSCRIBE_RETRY_MS);
        }
        break;
      case 'resync_required':
        this.resyncRequired(f.wid);
        break;
    }
  }

  private resyncRequired(wid: string) {
    if (useWorkspaces.getState().byWs[wid]) this.handlers?.onResync(wid);
    else {
      useRail.getState().dropCursor(wid);
      this.handlers?.onSummaryStale?.();
    }
  }

  /** 지금 /sync 폴백으로 따라잡는 중인가 (테스트·화면용) */
  get syncFallbackActive() {
    return this.syncActive;
  }

  private startSync() {
    if (this.syncActive || this.stopped) return;
    this.syncActive = true;
    void this.syncOnce();
  }

  private stopSync() {
    this.syncActive = false;
    clearTimeout(this.syncTimer);
  }

  /**
   * RT-03 WebSocket을 쓸 수 없을 때 GET /sync로 커서 이후 이벤트를 받는다.
   * hasMore면 받은 cursor로 곧바로 이어 받고, 이벤트는 WS `event` 프레임과 같은 처리기로 반영한다(멱등: seq ≤ 커서는 버린다)
   */
  async syncOnce() {
    if (this.syncing || !this.syncActive) return;
    this.syncing = true;
    try {
      for (let page = 0; page < SYNC_MAX_PAGES && this.syncActive; page++) {
        const q = formatSyncCursors(cursors());
        const r = await api<SyncResponse>(
          'GET',
          q ? `/sync?cursors=${encodeURIComponent(q)}` : '/sync',
        );
        if (!this.syncActive) break; // 그사이 WebSocket이 열렸다 → 거기서 받는다
        let more = false;
        for (const w of r.workspaces) {
          if (w.resyncRequired) {
            this.resyncRequired(w.wid);
            continue;
          }
          for (const ev of w.events) this.onFrame(ev as unknown as ServerFrame);
          // 걸러진 이벤트도 지나간다 → 커서를 응답 위치로
          if (useWorkspaces.getState().byWs[w.wid])
            useWorkspaces.getState().setCursor(w.wid, w.cursor);
          else useRail.getState().setCursor(w.wid, w.cursor);
          if (w.hasMore) more = true;
        }
        if (!more) break;
      }
    } catch {
      // 네트워크·서버 오류: 다음 차례에 다시 시도한다
    } finally {
      this.syncing = false;
      if (this.syncActive) {
        clearTimeout(this.syncTimer);
        this.syncTimer = setTimeout(() => void this.syncOnce(), SYNC_POLL_MS);
      }
    }
  }

  /** 다시 붙는 중 상태. 재시작 직후 조용한 시간에는 배너를 띄우지 않게 connecting으로 둔다 */
  private setRetrying(retrying: boolean) {
    const quiet = Date.now() < this.quietUntil;
    useSocketStatus.setState({ status: retrying && !quiet ? 'reconnecting' : 'connecting' });
  }

  private endQuiet() {
    this.quietUntil = 0;
    clearTimeout(this.quietTimer);
  }

  /** RT-04 1012: 0~5초 지터 뒤 다시 붙는다. attempt는 그대로(백오프·/sync 폴백에 세지 않는다) */
  private scheduleRestartReconnect() {
    if (this.stopped) return;
    if (!this.quietUntil) {
      this.quietUntil = Date.now() + RESTART_BANNER_DELAY_MS;
      clearTimeout(this.quietTimer);
      this.quietTimer = setTimeout(() => {
        this.quietUntil = 0;
        // 5초가 지나도 붙지 못했다 → 배너
        if (!this.stopped && useSocketStatus.getState().status !== 'open')
          useSocketStatus.setState({ status: 'reconnecting' });
      }, RESTART_BANNER_DELAY_MS);
    }
    useSocketStatus.setState({ status: 'connecting' });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.connect(), Math.random() * RESTART_JITTER_MAX_MS);
  }

  private scheduleReconnect() {
    if (this.stopped) return;
    this.setRetrying(true);
    const base = Math.min(
      TIMINGS.reconnectBackoffMaxMs,
      TIMINGS.reconnectBackoffMinMs * 2 ** this.attempt,
    );
    this.attempt += 1;
    // RT-03 계속 붙지 못하면(프록시 문제 등) 다시 붙을 때까지 /sync로 따라잡는다
    if (this.attempt >= SYNC_FALLBACK_AFTER_FAILURES) this.startSync();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.connect(), base / 2 + Math.random() * (base / 2));
  }
}

/** 불러온 워크스페이스는 스토어 커서, 아직 안 불러온 워크스페이스는 레일 요약 커서 */
export function cursors(): Record<string, number> {
  return {
    ...useRail.getState().cursors,
    ...Object.fromEntries(
      Object.values(useWorkspaces.getState().byWs).map((w) => [w.wid, w.cursor]),
    ),
  };
}

const eventListeners = new Set<(e: WeaveEvent) => void>();
/** 불러온 워크스페이스의 이벤트를 스토어에 반영한 뒤 받는다. 해제 함수를 돌려준다 */
export function onRealtimeEvent(fn: (e: WeaveEvent) => void): () => void {
  eventListeners.add(fn);
  return () => void eventListeners.delete(fn);
}

export const realtime = new RealtimeSocket();
setWatchListener((ids) => realtime.sendWatch(ids));

// 개발 모드 전용: E2E에서 네트워크 끊김을 흉내 내기 위한 훅 (운영 번들에는 들어가지 않는다)
if (import.meta.env.DEV) {
  (window as unknown as { __weaveRealtime?: unknown }).__weaveRealtime = {
    drop: () => realtime.dropForTest(),
  };
}
