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
const { realtime, cursors } = await import('./socket');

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
});
