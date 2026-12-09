import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { WorkspaceListItemDto } from '@weave/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBridge } from '../../platform/fakeBridge.test-util';
import { resetDesktopForTest } from '../../platform/desktopBridge';
import { useRail } from '../../stores/rail';
import { useSession } from '../../stores/session';
import { useWorkspaces } from '../../stores/workspace';

const resendFocus = vi.fn();
vi.mock('../../realtime/socket', () => ({ realtime: { resendFocus: () => resendFocus() } }));
const clearDnd = vi.fn(async () => ({}));
const setDnd = vi.fn(async (_until: string) => ({}));
vi.mock('../notifications/dnd', () => ({
  clearDnd: () => clearDnd(),
  setDnd: (u: string) => setDnd(u),
}));

const { DesktopIntegration, desktopBadge, deepLinkPath } = await import('./DesktopIntegration');
const { DesktopSettingsPanel } = await import('../settings/DesktopSettingsPanel');
const { DesktopLinkOffer } = await import('./DesktopLinkOffer');
const { setNotificationNavigator } = await import('../notifications/notifier');
const { NotifyBanner } = await import('../notifications/NotifyBanner');
const { useDesktopPermission } = await import('../../platform/desktopBridge');

const W1 = '0190f0b6-0000-7000-8000-0000000000a1';
const W2 = '0190f0b6-0000-7000-8000-0000000000a2';
const C = '0190f0b6-0000-7000-8000-00000000000c';
const M = '0190f0b6-0000-7000-8000-00000000000d';
const R = '0190f0b6-0000-7000-8000-00000000000e';
const list = [
  { id: W1, slug: 'sae-a', name: '세아', hasUnread: false, mentionCount: 0 },
  { id: W2, slug: 'dev-team', name: '개발', hasUnread: true, mentionCount: 4 },
] as unknown as WorkspaceListItemDto[];

function Where() {
  const l = useLocation();
  return <p data-testid="where">{`${l.pathname}${l.search}`}</p>;
}

let fake: ReturnType<typeof fakeBridge>;
const props = () => ({ onFocusSearch: vi.fn(), onOpenPreferences: vi.fn() });
const show = (p = props(), workspaces: WorkspaceListItemDto[] | null = list) => {
  const ui = (ws: WorkspaceListItemDto[] | undefined) => (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/w/x']}>
        <DesktopIntegration workspaces={ws} {...p} />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const r = render(ui(workspaces ?? undefined));
  return { ...r, p, setWorkspaces: (ws: WorkspaceListItemDto[]) => r.rerender(ui(ws)) };
};

beforeEach(() => {
  resetDesktopForTest();
  fake = fakeBridge();
  fake.install();
  resendFocus.mockReset();
  clearDnd.mockClear();
  setDnd.mockClear();
  useWorkspaces.setState({ byWs: {} });
  useRail.setState({ summaries: {}, cursors: {} });
  useSession.setState({
    status: 'authed',
    me: { id: 'me', timezone: 'Asia/Seoul', dndUntil: null } as never,
  });
});
afterEach(() => {
  fake.uninstall();
  setNotificationNavigator(null);
  vi.restoreAllMocks();
});

describe('DESK-02 뱃지 계산', () => {
  it('DESK-02 모든 워크스페이스의 멘션 합계와 안 읽음 여부 (불러온 곳은 사이드바, 아니면 요약)', () => {
    const byWs = {
      [W1]: {
        channels: {
          a: { mentionCount: 2, hasUnread: true, muted: false },
          b: { mentionCount: 0, hasUnread: true, muted: true },
        },
      },
    } as never;
    expect(desktopBadge([W1, W2], byWs, { [W2]: { hasUnread: false, mentionCount: 3 } })).toEqual({
      mentionCount: 5,
      hasUnread: true,
    });
    expect(desktopBadge([W2], {}, {})).toEqual({ mentionCount: 0, hasUnread: false });
  });

  it('DESK-02 레일 요약이 바뀌면 setBadge를 다시 보낸다', async () => {
    useRail.setState({ summaries: { [W2]: { hasUnread: true, mentionCount: 4 } } });
    show();
    await waitFor(() =>
      expect(fake.bridge.setBadge).toHaveBeenLastCalledWith({ mentionCount: 4, hasUnread: true }),
    );
    act(() => useRail.setState({ summaries: { [W2]: { hasUnread: false, mentionCount: 0 } } }));
    await waitFor(() =>
      expect(fake.bridge.setBadge).toHaveBeenLastCalledWith({ mentionCount: 0, hasUnread: false }),
    );
  });
});

describe('DESK 셸 연동', () => {
  it('NOTI-04 마운트하면 getInfo로 OS 권한을 받고 focus를 다시 보낸다', async () => {
    show();
    await waitFor(() => expect(resendFocus).toHaveBeenCalled());
    expect(fake.bridge.getInfo).toHaveBeenCalled();
  });

  it('DESK-02 NOTI-04 알림을 누르면 그 메시지(스레드 답글이면 스레드)로 이동한다', async () => {
    const navigate = vi.fn();
    show();
    setNotificationNavigator(navigate);
    act(() => fake.emit.click({ wid: W1, channelId: C, messageId: M, threadRootId: R }));
    expect(navigate).toHaveBeenCalledWith(`/w/${W1}/c/${C}?thread=${R}&m=${R}`);
  });

  it('DESK-05 딥링크는 slug를 워크스페이스 ID로 바꿔 이동하고, 목록이 오기 전에 온 링크는 기다렸다 연다', () => {
    const r = show(props(), null);
    act(() =>
      fake.emit.link({ workspaceSlug: 'dev-team', channelId: C, messageId: M, threadRootId: null }),
    );
    expect(screen.getByTestId('where')).toHaveTextContent('/w/x');
    r.setWorkspaces(list);
    expect(screen.getByTestId('where')).toHaveTextContent(`/w/${W2}/c/${C}?m=${M}`);
    act(() =>
      fake.emit.link({ workspaceSlug: 'sae-a', channelId: C, messageId: null, threadRootId: null }),
    );
    expect(screen.getByTestId('where')).toHaveTextContent(`/w/${W1}/c/${C}`);
  });

  it('DESK-05 참여하지 않은(또는 없는) 워크스페이스 링크는 이동하지 않고 안내한다', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'x' } }), {
        status: 404,
      }),
    );
    show();
    act(() =>
      fake.emit.link({ workspaceSlug: 'nope', channelId: C, messageId: null, threadRootId: null }),
    );
    expect(await screen.findByText(/링크를 열 수 없습니다/)).toBeInTheDocument();
    expect(fetch.mock.calls[0]![0]).toBe('/api/v1/workspaces/by-slug/nope');
    expect(screen.getByTestId('where')).toHaveTextContent('/w/x');
    expect(screen.getByRole('status')).toHaveTextContent('링크를 열 수 없습니다');
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.queryByText(/링크를 열 수 없습니다/)).toBeNull();
  });

  it('WS-05 DESK-05 바꾸기 전 slug(30일 안)의 딥링크는 by-slug로 찾아 지금 워크스페이스로 연다', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ workspaceId: W2, slug: 'dev-team', redirected: true }), {
        status: 200,
      }),
    );
    show();
    act(() =>
      fake.emit.link({ workspaceSlug: 'old-dev', channelId: C, messageId: M, threadRootId: null }),
    );
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent(`/w/${W2}/c/${C}?m=${M}`),
    );
  });

  it('DESK-05 deepLinkPath: 스레드 답글은 스레드를 연다', () => {
    expect(
      deepLinkPath({ workspaceSlug: 'sae-a', channelId: C, messageId: M, threadRootId: R }, list),
    ).toBe(`/w/${W1}/c/${C}?thread=${R}&m=${R}`);
  });

  it('SRCH-01 DESK-06 메뉴 명령: focus-search는 검색창, open-preferences는 설정', () => {
    const { p } = show();
    act(() => fake.emit.command('focus-search'));
    expect(p.onFocusSearch).toHaveBeenCalledTimes(1);
    act(() => fake.emit.command('open-preferences'));
    expect(p.onOpenPreferences).toHaveBeenCalledTimes(1);
  });

  it('DESK-03 NOTI-05 트레이 방해금지: 꺼져 있으면 1시간 켜고, 켜져 있으면 끈다. 상태는 setDndState로 알린다', async () => {
    show();
    await waitFor(() =>
      expect(fake.bridge.setDndState).toHaveBeenLastCalledWith({ active: false }),
    );
    act(() => fake.emit.command('toggle-dnd'));
    await waitFor(() => expect(setDnd).toHaveBeenCalledTimes(1));
    const until = Date.parse(setDnd.mock.calls[0]![0]);
    expect(until - Date.now()).toBeGreaterThan(59 * 60_000);
    act(() =>
      useSession.setState({
        me: { ...useSession.getState().me!, dndUntil: new Date(until).toISOString() },
      }),
    );
    await waitFor(() => expect(fake.bridge.setDndState).toHaveBeenLastCalledWith({ active: true }));
    act(() => fake.emit.command('toggle-dnd'));
    await waitFor(() => expect(clearDnd).toHaveBeenCalledTimes(1));
  });

  it('DESK-04 업데이트가 준비되면 배너를 보이고, 버튼은 restartToUpdate를 부른다', () => {
    show();
    expect(screen.queryByRole('button', { name: '다시 시작하여 업데이트' })).toBeNull();
    act(() => fake.emit.update({ version: '0.2.0' }));
    expect(screen.getByText(/0\.2\.0/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '다시 시작하여 업데이트' }));
    expect(fake.bridge.restartToUpdate).toHaveBeenCalled();
  });

  it('DESK-01 언마운트하면 셸 구독을 모두 해지한다', () => {
    const r = show();
    expect(fake.listeners()).toBe(4);
    r.unmount();
    expect(fake.listeners()).toBe(0);
  });
});

describe('DESK-02 DESK-03 데스크톱 앱 설정', () => {
  it('DESK-03 세 가지 기기 설정을 보여주고, 바꾸면 updateSettings로 저장한다', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DesktopSettingsPanel />
      </QueryClientProvider>,
    );
    const tray = await screen.findByRole('switch', { name: '창을 닫으면 트레이에 남기기' });
    expect(tray).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: '로그인할 때 자동 실행' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    const flash = screen.getByRole('switch', { name: /멘션이 오면/ });
    fireEvent.click(flash);
    expect(fake.bridge.updateSettings).toHaveBeenCalledWith({ flashOnMention: false });
    await waitFor(() => expect(flash).toHaveAttribute('aria-checked', 'false'));
  });
});

describe('DESK-05 웹의 "데스크톱 앱에서 열기"', () => {
  const entry = { wid: W1, channelId: C, messageId: M };
  beforeEach(() => {
    fake.uninstall(); // 웹 모드
    localStorage.clear();
  });

  it('DESK-05 메시지 링크로 들어오면 제안하고, 닫으면 다시 보이지 않는다', () => {
    const r = render(<DesktopLinkOffer wid={W1} workspaceSlug="sae-a" entry={entry} />);
    expect(screen.getByRole('button', { name: '데스크톱 앱에서 열기' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '데스크톱 앱 안내 닫기' }));
    expect(screen.queryByRole('button', { name: '데스크톱 앱에서 열기' })).toBeNull();
    r.unmount();
    render(<DesktopLinkOffer wid={W1} workspaceSlug="sae-a" entry={entry} />);
    expect(screen.queryByRole('button', { name: '데스크톱 앱에서 열기' })).toBeNull();
  });

  it('DESK-05 메시지 링크가 아니거나, 데스크톱 앱 안이면 제안하지 않는다', () => {
    render(<DesktopLinkOffer wid={W1} workspaceSlug="sae-a" entry={null} />);
    expect(screen.queryByRole('button', { name: '데스크톱 앱에서 열기' })).toBeNull();
    fake.install();
    render(<DesktopLinkOffer wid={W1} workspaceSlug="sae-a" entry={entry} />);
    expect(screen.queryByRole('button', { name: '데스크톱 앱에서 열기' })).toBeNull();
  });
});

describe('DESK 디자인 검토 보정', () => {
  it('DESK-04 다시 시작이 실패하면 같은 배너에 오류 문구와 다시 시도를 보여준다 (진행 중에는 loading)', async () => {
    let reject!: (e: Error) => void;
    fake.bridge.restartToUpdate.mockImplementationOnce(
      () => new Promise<void>((_r, j) => (reject = j)),
    );
    show();
    act(() => fake.emit.update({ version: '0.2.0' }));
    const btn = screen.getByRole('button', { name: '다시 시작하여 업데이트' });
    fireEvent.click(btn);
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    await act(async () => reject(new Error('fail')));
    expect(screen.getByText('다시 시작하지 못했습니다. 다시 시도해 주세요.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(fake.bridge.restartToUpdate).toHaveBeenCalledTimes(2);
  });

  it('DESK-05 같은 딥링크 실패가 반복되면 안내를 새로 그린다 (낭독되도록)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'x' } }), {
          status: 404,
        }),
    );
    show();
    const bad = { workspaceSlug: 'nope', channelId: C, messageId: null, threadRootId: null };
    act(() => fake.emit.link(bad));
    const first = await screen.findByText(/링크를 열 수 없습니다/);
    act(() => fake.emit.link(bad));
    await waitFor(() => expect(screen.getByText(/링크를 열 수 없습니다/)).not.toBe(first));
  });

  it('DESK-02 데스크톱 설정을 불러오지 못하면 alert와 다시 시도 (refetch)', async () => {
    fake.bridge.getSettings.mockRejectedValueOnce(new Error('ipc'));
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <DesktopSettingsPanel />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '데스크톱 앱 설정을 불러오지 못했습니다',
    );
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(
      await screen.findByRole('switch', { name: '로그인할 때 자동 실행' }),
    ).toBeInTheDocument();
    expect(fake.bridge.getSettings).toHaveBeenCalledTimes(2);
  });

  it('DESK-02 데스크톱 설정 저장이 실패하면 alert로 알리고 값을 되돌린다', async () => {
    fake.bridge.updateSettings.mockRejectedValueOnce(new Error('ipc'));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DesktopSettingsPanel />
      </QueryClientProvider>,
    );
    const tray = await screen.findByRole('switch', { name: '창을 닫으면 트레이에 남기기' });
    fireEvent.click(tray);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('설정을 저장하지 못했습니다'),
    );
    expect(tray).toHaveAttribute('aria-checked', 'true');
  });

  it('NOTI-04 DESK-02 OS가 알림을 거부했으면 사이드바에 시스템 설정 안내 (권한을 받기 전·허용이면 없음)', () => {
    localStorage.clear();
    const r = render(<NotifyBanner />);
    expect(screen.queryByText(/시스템 설정 > 알림/)).toBeNull(); // 아직 모름
    act(() => useDesktopPermission.setState({ permission: 'denied', known: true }));
    expect(screen.getByText(/시스템 설정 > 알림에서 세아위브를 허용해 주세요/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '알림 켜기' })).toBeNull(); // 브라우저 권한 요청 없음
    act(() => useDesktopPermission.setState({ permission: 'granted', known: true }));
    expect(screen.queryByText(/시스템 설정 > 알림/)).toBeNull();
    r.unmount();
  });
});
