import type { BootstrapResponse } from '@weave/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRail } from '../stores/rail';
import { useSession } from '../stores/session';
import { useWorkspaces } from '../stores/workspace';

vi.mock('../api/client', () => ({
  api: vi.fn(async () => ({ ticket: 't' })),
  setSession: vi.fn(),
  onSession: vi.fn(),
}));

class FakeWS {
  static OPEN = 1;
  static last: FakeWS | null = null;
  readyState = 0;
  sent: Array<Record<string, unknown>> = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor() {
    FakeWS.last = this;
  }
  send(s: string) {
    this.sent.push(JSON.parse(s));
  }
  close() {}
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  frame(f: unknown) {
    this.onmessage?.({ data: JSON.stringify(f) });
  }
  subs() {
    return this.sent.filter((f) => f.t === 'subscribe');
  }
}
vi.stubGlobal('WebSocket', FakeWS);
const { realtime, cursors, useSocketStatus } = await import('./socket');

const LOADED = 'w-loaded';
const boot = {
  workspace: { id: LOADED, name: 'x', slug: 'x', iconUrl: null, role: 'member' },
  me: { userId: 'me', role: 'member' },
  channels: [],
  users: [],
  eventSeq: 7,
} as unknown as BootstrapResponse;

beforeEach(async () => {
  vi.useFakeTimers();
  useWorkspaces.setState({ byWs: {} });
  useWorkspaces.getState().load(boot);
  useRail.setState({ summaries: {}, cursors: {} });
  useSession.setState({ status: 'authed', me: { id: 'me' } as never });
  realtime.start({ onResync: vi.fn(), onSummaryStale: vi.fn() });
  await vi.waitFor(() => expect(FakeWS.last).not.toBeNull());
  FakeWS.last!.open();
});
afterEach(() => {
  realtime.stop();
  FakeWS.last = null;
  vi.useRealTimers();
});

describe('RT-01 / WS-02 실시간 연결', () => {
  it('RT-01 짧은 시간에 여러 번 resubscribe해도 subscribe는 한 번만 보낸다 (게이트웨이 한도)', () => {
    const ws = FakeWS.last!;
    expect(ws.subs()).toHaveLength(1); // 연결 직후
    realtime.resubscribe();
    realtime.resubscribe();
    realtime.resubscribe();
    vi.advanceTimersByTime(299);
    expect(ws.subs()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(ws.subs()).toHaveLength(2);
  });

  it('RT-01 RATE_LIMITED 오류 프레임을 받으면 잠시 뒤 한 번만 다시 subscribe한다', () => {
    const ws = FakeWS.last!;
    ws.frame({ t: 'error', code: 'RATE_LIMITED', message: 'x' });
    ws.frame({ t: 'error', code: 'RATE_LIMITED', message: 'x' });
    vi.advanceTimersByTime(5_000);
    expect(ws.subs()).toHaveLength(2);
    ws.frame({ t: 'error', code: 'RATE_LIMITED', message: 'x' });
    vi.advanceTimersByTime(10_000);
    expect(ws.subs()).toHaveLength(2);
  });

  it('ADM-02 RT-03 불러온 워크스페이스가 ready.cursors에 없으면(끊긴 사이 빠짐) 셸에 알린다', () => {
    const onMissingWorkspaces = vi.fn();
    realtime.start({ onResync: vi.fn(), onSummaryStale: vi.fn(), onMissingWorkspaces });
    const ws = FakeWS.last!;
    ws.frame({ t: 'ready', cursors: { [LOADED]: 9 } });
    expect(onMissingWorkspaces).not.toHaveBeenCalled();
    ws.frame({ t: 'ready', cursors: { 'w-other': 40 } });
    expect(onMissingWorkspaces).toHaveBeenCalledWith([LOADED]);
  });

  it('WS-02 안 불러온 워크스페이스의 이벤트는 레일 요약에 반영하고, 커서를 subscribe에 함께 보낸다', () => {
    const ws = FakeWS.last!;
    ws.frame({ t: 'ready', cursors: { [LOADED]: 9, 'w-other': 40 } });
    expect(useWorkspaces.getState().byWs[LOADED]!.cursor).toBe(9);
    ws.frame({
      t: 'event',
      wid: 'w-other',
      seq: 41,
      type: 'message.created',
      data: { message: { kind: 'user', threadRootId: null, userId: 'someone' } },
    });
    expect(useRail.getState().summaries['w-other']).toEqual({ hasUnread: true, mentionCount: 0 });
    expect(cursors()).toEqual({ [LOADED]: 9, 'w-other': 41 });
  });

  it('WS-02 티켓을 기다리는 사이 stop()→start()가 와도 소켓은 하나만 만든다 (StrictMode)', async () => {
    realtime.stop();
    FakeWS.last = null;
    let made = 0;
    const Orig = FakeWS;
    vi.stubGlobal(
      'WebSocket',
      class extends Orig {
        constructor() {
          super();
          made += 1;
        }
      },
    );
    realtime.start({ onResync: vi.fn() });
    realtime.stop();
    realtime.start({ onResync: vi.fn() });
    await vi.waitFor(() => expect(made).toBeGreaterThan(0));
    await Promise.resolve();
    await Promise.resolve();
    expect(made).toBe(1);
    vi.stubGlobal('WebSocket', Orig);
  });

  it('RT-01 subscribe가 아닌 프레임의 오류(typing BAD_FRAME, typing RATE_LIMITED)에는 재구독하지 않는다', () => {
    const ws = FakeWS.last!;
    ws.frame({ t: 'error', code: 'BAD_FRAME', message: 'x', frame: 'typing' });
    ws.frame({ t: 'error', code: 'RATE_LIMITED', message: 'x', frame: 'typing' });
    vi.advanceTimersByTime(10_000);
    expect(ws.subs()).toHaveLength(1);
    ws.frame({ t: 'error', code: 'RATE_LIMITED', message: 'x', frame: 'subscribe' });
    vi.advanceTimersByTime(5_000);
    expect(ws.subs()).toHaveLength(2);
  });

  it('PRES-02 입력 중 ephemeral은 저장하고(내 신호는 무시), 그 사람의 메시지가 오면 지운다', async () => {
    const { usePresence, typingKey } = await import('../stores/presence');
    usePresence.setState({ typing: {} });
    const ws = FakeWS.last!;
    const C = '0190f0b6-0000-7000-8000-0000000000c1';
    ws.frame({
      t: 'ephemeral',
      wid: LOADED,
      type: 'typing',
      data: { channelId: C, threadRootId: null, userId: 'bob' },
    });
    ws.frame({
      t: 'ephemeral',
      wid: LOADED,
      type: 'typing',
      data: { channelId: C, threadRootId: null, userId: 'me' },
    });
    const key = typingKey(LOADED, C, null);
    expect(Object.keys(usePresence.getState().typing[key]!)).toEqual(['bob']);
    ws.frame({
      t: 'event',
      wid: LOADED,
      seq: 8,
      type: 'message.created',
      data: {
        message: { userId: 'bob', channelId: C, threadRootId: null, kind: 'user', seq: 2, id: 'm' },
      },
    });
    expect(usePresence.getState().typing[key]).toEqual({});
  });

  it('PRES-01 presence ephemeral을 반영하고, ready 뒤에는 지금 보는 사용자·포커스를 다시 보낸다', async () => {
    const { usePresence, watchUser } = await import('../stores/presence');
    const ws = FakeWS.last!;
    ws.frame({
      t: 'ephemeral',
      wid: null,
      type: 'presence',
      data: { userId: 'bob', presence: 'away' },
    });
    expect(usePresence.getState().presence.bob).toBe('away');
    const off = watchUser('0190f0b6-0000-7000-8000-000000000003');
    realtime.sendFocus('active', LOADED, null);
    ws.sent.length = 0;
    ws.frame({ t: 'ready', cursors: {} });
    expect(ws.sent.map((f) => f.t)).toEqual(['presence.watch', 'focus']);
    expect(ws.sent[0]!.userIds).toEqual(['0190f0b6-0000-7000-8000-000000000003']);
    off();
  });

  it('RT-04 종료 코드 4008(동시 연결 상한)이면 자동으로 다시 붙지 않고, [다시 연결]을 눌러야 붙는다', async () => {
    const { useSocketStatus } = await import('./socket');
    const ws = FakeWS.last!;
    ws.onclose?.({ code: 4008 });
    expect(useSocketStatus.getState().status).toBe('displaced');
    FakeWS.last = null;
    vi.advanceTimersByTime(60_000);
    expect(FakeWS.last).toBeNull(); // 재연결 시도 없음
    realtime.reconnectManually();
    await vi.waitFor(() => expect(FakeWS.last).not.toBeNull());
  });

  it('THR-04 THR-05 다른 사람의 스레드 답글이 오면 사이드바 "스레드" 수를 다시 받는다 (500ms 묶음, 내 답글은 아님)', async () => {
    const { api } = await import('../api/client');
    const calls = () =>
      (api as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter((c) =>
        String(c[1]).includes('/threads?limit=1'),
      );
    const before = calls().length;
    const ws = FakeWS.last!;
    const C = '0190f0b6-0000-7000-8000-0000000000c1';
    const reply = (seq: number, userId: string) => ({
      t: 'event',
      wid: LOADED,
      seq,
      type: 'message.created',
      data: {
        message: { id: `r${seq}`, userId, channelId: C, threadRootId: 'root', kind: 'user', seq },
      },
    });
    ws.frame(reply(20, 'me'));
    vi.advanceTimersByTime(600);
    expect(calls().length).toBe(before);
    ws.frame(reply(21, 'bob'));
    ws.frame(reply(22, 'carol'));
    vi.advanceTimersByTime(600);
    expect(calls().length).toBe(before + 1);
  });

  it('RT-03 WebSocket이 계속 붙지 못하면 GET /sync로 따라잡는다: hasMore면 이어 받고, 같은 처리기로 멱등 반영, resyncRequired면 다시 불러오고, WS가 열리면 멈춘다', async () => {
    const { api } = await import('../api/client');
    const mock = api as unknown as ReturnType<typeof vi.fn>;
    const OTHER = 'w-other';
    const onResync = vi.fn();
    realtime.start({ onResync, onSummaryStale: vi.fn() }); // 이미 시작됨 → 처리기만 바꾼다
    useRail.getState().setCursor(OTHER, 3);
    const msg = (seq: number) => ({
      t: 'event',
      wid: OTHER,
      seq,
      type: 'message.created',
      data: {
        message: {
          id: `m${seq}`,
          userId: 'bob',
          channelId: 'c',
          threadRootId: null,
          kind: 'user',
          seq,
        },
      },
    });
    const syncCalls: string[] = [];
    let ticketOk = false;
    mock.mockImplementation(async (_m: string, path: string) => {
      if (path === '/realtime/ticket') {
        if (ticketOk) return { ticket: 't' };
        throw new Error('down');
      }
      if (path.startsWith('/sync')) {
        syncCalls.push(decodeURIComponent(path));
        if (syncCalls.length === 1)
          return {
            workspaces: [
              { wid: OTHER, events: [msg(4)], cursor: 4, hasMore: true, resyncRequired: false },
              { wid: LOADED, events: [], cursor: 7, hasMore: false, resyncRequired: true },
            ],
          };
        // 두 번째 페이지: 앞에서 받은 이벤트가 다시 와도(멱등) 한 번만 반영, 걸러진 이벤트로 커서가 앞서 간다
        return {
          workspaces: [
            {
              wid: OTHER,
              events: [msg(4), msg(6)],
              cursor: 9,
              hasMore: false,
              resyncRequired: false,
            },
          ],
        };
      }
      return { ticket: 't' };
    });
    try {
      FakeWS.last!.onclose?.({ code: 1006 });
      // 실패 1·2번째까지는 /sync를 쓰지 않는다
      await vi.advanceTimersByTimeAsync(1_000);
      expect(syncCalls).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(2_000);
      await vi.waitFor(() => expect(syncCalls).toHaveLength(2));
      expect(syncCalls[0]).toContain(`${OTHER}:3`);
      expect(syncCalls[0]).toContain(`${LOADED}:7`);
      expect(syncCalls[1]).toContain(`${OTHER}:4`);
      expect(onResync).toHaveBeenCalledWith(LOADED);
      expect(useRail.getState().cursors[OTHER]).toBe(9);
      expect(useRail.getState().summaries[OTHER]?.hasUnread).toBe(true);
      expect(realtime.syncFallbackActive).toBe(true);
      // 다음 차례 (15초 뒤)
      await vi.advanceTimersByTimeAsync(15_000);
      expect(syncCalls.length).toBeGreaterThanOrEqual(3);
      // WebSocket이 다시 열리면 멈춘다
      ticketOk = true;
      FakeWS.last = null;
      await vi.advanceTimersByTimeAsync(30_000);
      await vi.waitFor(() => expect(FakeWS.last).not.toBeNull());
      FakeWS.last!.open();
      FakeWS.last!.frame({ t: 'ready', cursors: {} });
      expect(realtime.syncFallbackActive).toBe(false);
      const n = syncCalls.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(syncCalls).toHaveLength(n);
    } finally {
      mock.mockImplementation(async () => ({ ticket: 't' }));
    }
  });

  it('RT-03 RT-04 열리자마자(ready 전) 끊기는 연결도 연속 실패로 세어 백오프를 늘리고 /sync로 넘어간다', async () => {
    const { api } = await import('../api/client');
    const mock = api as unknown as ReturnType<typeof vi.fn>;
    const ticketCalls = () => mock.mock.calls.filter((c) => c[1] === '/realtime/ticket').length;
    const syncCalls = () => mock.mock.calls.filter((c) => String(c[1]).startsWith('/sync')).length;
    mock.mockImplementation(async (_m: string, path: string) =>
      path.startsWith('/sync') ? { workspaces: [] } : { ticket: 't' },
    );
    try {
      const flap = async () => {
        await vi.waitFor(() => expect(FakeWS.last).not.toBeNull());
        const ws = FakeWS.last!;
        FakeWS.last = null;
        ws.open(); // 열리지만 ready 없이
        ws.onclose?.({ code: 1006 });
      };
      const before = ticketCalls();
      FakeWS.last!.onclose?.({ code: 1006 }); // 처음 연결(ready 없음)도 실패 1번
      // 1번째 재시도는 최대 1초, 2번째는 최대 2초 뒤
      await vi.advanceTimersByTimeAsync(1_000);
      await flap();
      expect(ticketCalls()).toBe(before + 1);
      await vi.advanceTimersByTimeAsync(900); // 백오프가 0으로 돌아갔다면 여기서 다시 시도했다
      expect(ticketCalls()).toBe(before + 1);
      await vi.advanceTimersByTimeAsync(1_100);
      await flap();
      expect(ticketCalls()).toBe(before + 2);
      await vi.waitFor(() => expect(syncCalls()).toBeGreaterThan(0)); // 3번 이어서 실패 → /sync
      expect(realtime.syncFallbackActive).toBe(true);
      // ready를 받아야 실패 수가 0으로 돌아가고 /sync가 멈춘다
      await vi.advanceTimersByTimeAsync(4_000);
      await vi.waitFor(() => expect(FakeWS.last).not.toBeNull());
      FakeWS.last!.open();
      FakeWS.last!.frame({ t: 'ready', cursors: {} });
      expect(realtime.syncFallbackActive).toBe(false);
    } finally {
      mock.mockImplementation(async () => ({ ticket: 't' }));
    }
  });

  describe('RT-04 게이트웨이 재시작(1012)', () => {
    afterEach(() => vi.restoreAllMocks());
    const ticketCalls = async () => {
      const { api } = await import('../api/client');
      return (api as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(
        (c) => c[1] === '/realtime/ticket',
      ).length;
    };
    const ready = () => {
      FakeWS.last!.open();
      FakeWS.last!.frame({ t: 'ready', cursors: {} });
    };

    it('RT-04 1012면 0~5초 지터 뒤 다시 붙고, 그 사이 "연결 중…" 배너(reconnecting)를 띄우지 않는다', async () => {
      ready();
      vi.spyOn(Math, 'random').mockReturnValue(0.6); // 3초
      const before = await ticketCalls();
      FakeWS.last!.onclose?.({ code: 1012 });
      expect(useSocketStatus.getState().status).toBe('connecting');
      await vi.advanceTimersByTimeAsync(2_900);
      expect(await ticketCalls()).toBe(before);
      await vi.advanceTimersByTimeAsync(200);
      expect(await ticketCalls()).toBe(before + 1);
      expect(useSocketStatus.getState().status).toBe('connecting');
      ready();
      expect(useSocketStatus.getState().status).toBe('open');
      // 붙은 뒤에는 5초가 지나도 배너로 바뀌지 않는다
      await vi.advanceTimersByTimeAsync(5_000);
      expect(useSocketStatus.getState().status).toBe('open');
    });

    it('RT-04 1012 뒤 5초 안에 붙지 못하면 그때 배너를 띄운다 (재연결 실패도 그 전에는 조용히)', async () => {
      ready();
      vi.spyOn(Math, 'random').mockReturnValue(0.1); // 0.5초
      FakeWS.last!.onclose?.({ code: 1012 });
      await vi.advanceTimersByTimeAsync(600);
      await vi.waitFor(() => expect(FakeWS.last).not.toBeNull());
      FakeWS.last!.onclose?.({ code: 1006 }); // 새 게이트웨이가 아직 안 떴다
      expect(useSocketStatus.getState().status).toBe('connecting');
      await vi.advanceTimersByTimeAsync(4_500);
      expect(useSocketStatus.getState().status).toBe('reconnecting');
    });

    it('RT-04 1012는 연속 실패 수에 넣지 않는다: 여러 번 와도 /sync 폴백으로 넘어가지 않는다', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0);
      for (let i = 0; i < 3; i++) {
        FakeWS.last!.onclose?.({ code: 1012 });
        await vi.advanceTimersByTimeAsync(10);
        await vi.waitFor(() => expect(FakeWS.last).not.toBeNull());
        ready(); // 매번 다시 붙는다 → 연속 1012 수도 0으로
      }
      expect(realtime.syncFallbackActive).toBe(false);
    });

    it('RT-04 1012가 ready 없이 연속 3번을 넘으면 보통 백오프로 돌아간다', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0);
      const before = await ticketCalls();
      for (let i = 0; i < 3; i++) {
        FakeWS.last!.onclose?.({ code: 1012 });
        await vi.advanceTimersByTimeAsync(10); // 지터 0 → 바로 다시
        await vi.waitFor(() => expect(FakeWS.last).not.toBeNull());
        FakeWS.last!.open(); // 열리지만 ready 전에 또 1012
      }
      expect(await ticketCalls()).toBe(before + 3);
      FakeWS.last!.onclose?.({ code: 1012 }); // 4번째 → 백오프(attempt 0 → 0.5~1초, random 0이면 0.5초)
      await vi.advanceTimersByTimeAsync(10);
      expect(await ticketCalls()).toBe(before + 3);
      await vi.advanceTimersByTimeAsync(500);
      expect(await ticketCalls()).toBe(before + 4);
    });
  });
});
