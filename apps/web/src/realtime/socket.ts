import {
  TIMINGS,
  type WeaveEvent as WeaveEvent,
  type ClientFrame,
  type ServerFrame,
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

type Handlers = {
  onResync: (wid: string) => void;
  onOpen?: () => void;
  /** 안 불러온 워크스페이스의 레일 요약을 이벤트만으로 맞출 수 없을 때 (서버 요약을 다시 받는다) */
  onSummaryStale?: () => void;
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
    useSocketStatus.setState({ status: this.attempt === 0 ? 'connecting' : 'reconnecting' });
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
      this.attempt = 0;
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
        useSocketStatus.setState({ status: 'displaced' });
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
        if (store.byWs[e.wid]) {
          store.apply(e);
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
      case 'ready':
        for (const [wid, seq] of Object.entries(f.cursors)) {
          if (store.byWs[wid]) store.setCursor(wid, seq);
          else useRail.getState().setCursor(wid, seq);
        }
        this.subRetried = false;
        // 연결이 바뀌면 서버의 구독·포커스 상태도 새로 시작한다 → 다시 알린다
        this.sendWatch(watchedUsers());
        if (this.lastFocus) this.send(this.lastFocus);
        useSocketStatus.setState({ status: 'open', everOpened: true });
        this.handlers?.onOpen?.();
        break;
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
        if (store.byWs[f.wid]) this.handlers?.onResync(f.wid);
        else {
          useRail.getState().dropCursor(f.wid);
          this.handlers?.onSummaryStale?.();
        }
        break;
    }
  }

  private scheduleReconnect() {
    if (this.stopped) return;
    useSocketStatus.setState({ status: 'reconnecting' });
    const base = Math.min(
      TIMINGS.reconnectBackoffMaxMs,
      TIMINGS.reconnectBackoffMinMs * 2 ** this.attempt,
    );
    this.attempt += 1;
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

export const realtime = new RealtimeSocket();
setWatchListener((ids) => realtime.sendWatch(ids));

// 개발 모드 전용: E2E에서 네트워크 끊김을 흉내 내기 위한 훅 (운영 번들에는 들어가지 않는다)
if (import.meta.env.DEV) {
  (window as unknown as { __weaveRealtime?: unknown }).__weaveRealtime = {
    drop: () => realtime.dropForTest(),
  };
}
