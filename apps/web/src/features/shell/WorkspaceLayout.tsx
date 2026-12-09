import type { ReadAllResponse } from '@weave/shared';
import {
  Banner,
  Button,
  IconButton,
  NARROW_QUERY,
  Spinner,
  useMediaQuery,
  useModalLayer,
} from '@weave/ui';
import { Info, Menu as MenuIcon, RefreshCw, WifiOff } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, Outlet, useLocation, useNavigate, useParams } from 'react-router';
import { api, setSession } from '../../api/client';
import { t } from '../../i18n';
import { pickChannel, pickWorkspace } from '../../lib/lastLocation';
import { realtime, useSocketStatus } from '../../realtime/socket';
import { useSession } from '../../stores/session';
import { useWorkspaces } from '../../stores/workspace';
import { flush } from '../channel/sendQueue';
import { setManualAway, useFocusReporter } from '../presence/useFocusReporter';
import { Sidebar } from '../sidebar/Sidebar';
import { Rail } from './Rail';
import { SearchBar, type SearchBarHandle } from '../search/SearchBar';
import { useNotificationsBoot } from '../notifications/useNotificationsBoot';
import { preventWindowFileDrop } from '../../lib/windowFileDrop';
import { useRestoreFocus } from '../../lib/restoreFocus';
import { isDesktop } from '../../platform/desktopBridge';
import { DesktopIntegration } from './DesktopIntegration';
import { DesktopLinkOffer } from './DesktopLinkOffer';
import { useBootstrap, useMyWorkspaces, useResync, useSummaryRefresh } from './useWorkspaceData';
import { exitWorkspace, isGone, useWorkspaceExit, verifyMembership } from './useWorkspaceExit';
import { useQueryClient } from '@tanstack/react-query';
import { useShellNotice } from '../../stores/shellNotice';

// 대화상자는 열 때 불러온다 (초기 번들 줄이기)
const CreateChannelDialog = lazy(() =>
  import('../dialogs/CreateChannelDialog').then((m) => ({ default: m.CreateChannelDialog })),
);
const BrowseChannelsDialog = lazy(() =>
  import('../dialogs/BrowseChannelsDialog').then((m) => ({ default: m.BrowseChannelsDialog })),
);
const NewDmDialog = lazy(() =>
  import('../dialogs/NewDmDialog').then((m) => ({ default: m.NewDmDialog })),
);
const CreateWorkspaceDialog = lazy(() =>
  import('../dialogs/CreateWorkspaceDialog').then((m) => ({ default: m.CreateWorkspaceDialog })),
);
const InviteDialog = lazy(() =>
  import('../invites/InviteDialog').then((m) => ({ default: m.InviteDialog })),
);
const QuickSwitcher = lazy(() =>
  import('../quick-switcher/QuickSwitcher').then((m) => ({ default: m.QuickSwitcher })),
);
const StatusDialog = lazy(() =>
  import('../presence/StatusDialog').then((m) => ({ default: m.StatusDialog })),
);
const DndDialog = lazy(() =>
  import('../notifications/DndDialog').then((m) => ({ default: m.DndDialog })),
);
const LeaveWorkspaceDialog = lazy(() =>
  import('../dialogs/LeaveWorkspaceDialog').then((m) => ({ default: m.LeaveWorkspaceDialog })),
);
const SettingsDialog = lazy(() =>
  import('../settings/SettingsDialog').then((m) => ({ default: m.SettingsDialog })),
);

type DialogName =
  | 'createChannel'
  | 'browse'
  | 'dm'
  | 'workspace'
  | 'settings'
  | 'invite'
  | 'switcher'
  | 'status'
  | 'dnd'
  | 'notifySettings'
  | 'desktopSettings'
  | 'leave'
  | null;

const IS_DESKTOP = isDesktop();
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
/** aria-keyshortcuts 형식 */
const SEARCH_SHORTCUT = `${IS_MAC ? 'Meta' : 'Control'}+${IS_DESKTOP ? '' : 'Shift+'}F`;

/** 열려 있는 대화상자가 있으면 전역 단축키를 쓰지 않는다 (Esc는 대화상자를 닫는 데 쓴다) */
const dialogOpen = () => !!document.querySelector('[role="dialog"], [role="alertdialog"]');

export function WorkspaceLayout() {
  const { wid, cid } = useParams();
  const navigate = useNavigate();
  const userId = useSession((s) => s.me?.id);
  const workspaces = useMyWorkspaces();
  const boot = useBootstrap(wid);
  const ws = useWorkspaces((s) => (wid ? s.byWs[wid] : undefined));
  const socket = useSocketStatus();
  const resync = useResync();
  const refreshSummary = useSummaryRefresh();
  const [dialog, setDialog] = useState<DialogName>(null);
  // 대화상자를 닫으면 열기 전 포커스(보통 작성기, 또는 연 버튼)로 돌아간다
  useRestoreFocus(dialog !== null);
  const [status, setStatus] = useState<string | null>(null);
  // PRES-01 활동 상태·보고 있는 대화방 보고
  useFocusReporter(wid, cid);
  // NOTI-04 알림 클릭 이동·권한 변화·Web Push 구독
  useNotificationsBoot();
  const searchRef = useRef<SearchBarHandle>(null);
  const qc = useQueryClient();
  // 소켓 처리기는 한 번만 등록한다 → 지금 주소·navigate는 ref로 읽는다
  const nav = useRef({ wid, navigate });
  nav.current = { wid, navigate };
  // ADM-02/WS-06 내가 빠진 워크스페이스를 닫고 안내한다
  useWorkspaceExit();
  // UX-04 768px 미만: 레일+사이드바는 왼쪽 드로어(오버레이)
  const narrow = useMediaQuery(NARROW_QUERY);
  const [navOpen, setNavOpen] = useState(false);
  const drawer = useRef<HTMLDivElement>(null);
  // 대화방을 고르면(주소가 바뀌면) 닫는다. 이때는 새 화면(작성기)에 포커스를 두고 햄버거로 돌려주지 않는다
  const navRestore = useRef(true);
  const { pathname } = useLocation();
  useEffect(() => {
    navRestore.current = false;
    setNavOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (!narrow) setNavOpen(false);
  }, [narrow]);
  // 드로어에서 대화상자(설정·채널 만들기 등)를 열면 드로어는 닫는다. 대화상자를 닫으면 햄버거로 돌아간다(useRestoreFocus)
  useEffect(() => {
    if (!dialog) return;
    navRestore.current = false;
    setNavOpen(false);
  }, [dialog]);
  const closeNav = useCallback(() => {
    navRestore.current = true;
    setNavOpen(false);
  }, []);
  useModalLayer(drawer, {
    active: narrow && navOpen,
    onEscape: closeNav,
    restoreFocus: navRestore.current,
  });

  useEffect(() => {
    // RT-05 다시 연결되면(또는 브라우저가 온라인이 되면) 전송 대기열을 순서대로 보낸다
    realtime.start({
      onResync: resync,
      onOpen: () => void flush(),
      onSummaryStale: refreshSummary,
      // 끊긴 사이 빠진 워크스페이스: bootstrap이 404·403이면 나간 것으로 처리한다
      onMissingWorkspaces: (wids) => {
        for (const w of wids)
          void verifyMembership(qc, w).then((r) => {
            if (r === 'gone')
              exitWorkspace(qc, nav.current.navigate, nav.current.wid, w, 'deactivated');
          });
      },
    });
    // FILE-01 드롭 영역 밖에 파일을 놓아도 브라우저가 파일을 열지 않게
    const stopDrop = preventWindowFileDrop();
    const online = () => void flush();
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('online', online);
      stopDrop();
      realtime.stop();
    };
  }, []);

  // WS-02 Ctrl/Cmd + 1~9 로 워크스페이스 전환, NOTI-01 Shift+Esc 워크스페이스 전체 읽음
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      // SRCH-01 검색창: 데스크톱은 Ctrl/Cmd+F, 웹은 브라우저 찾기와 겹치지 않게 Ctrl/Cmd+Shift+F
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && (e.shiftKey || IS_DESKTOP)) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      // SRCH-03 Ctrl/Cmd+K 빠른 전환기
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && wid) {
        e.preventDefault();
        setDialog((d) => (d === 'switcher' ? null : 'switcher'));
        return;
      }
      if (e.key === 'Escape' && e.shiftKey && wid && !dialogOpen()) {
        e.preventDefault();
        useWorkspaces.getState().markAllReadLocal(wid);
        setStatus(t('shell.allRead'));
        void api<ReadAllResponse>('POST', `/workspaces/${wid}/read-all`)
          .then((r) => {
            const s = useWorkspaces.getState();
            for (const c of r.channels)
              s.setReadState(wid, c.channelId, c.lastReadSeq, c.mentionCount, true);
          })
          .catch(() => {});
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || !/^[1-9]$/.test(e.key)) return;
      const target = workspaces.data?.[Number(e.key) - 1];
      if (target) {
        e.preventDefault();
        navigate(`/w/${target.id}`);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [workspaces.data, navigate, wid]);

  useEffect(() => {
    if (wid && boot.isError && isGone(boot.error))
      exitWorkspace(qc, navigate, wid, wid, 'deactivated', true);
  }, [boot.isError, boot.error, wid, qc, navigate]);

  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(null), 3_000);
    return () => clearTimeout(timer);
  }, [status]);

  // 새로고침 뒤 bootstrap이 404·403이면 일반 오류 화면이 아니라 "빠진 워크스페이스"로 처리한다 (effect가 옮긴다)
  const bootGone = boot.isError && isGone(boot.error);
  if (bootGone) return <FullSpinner />;
  if (boot.isError || workspaces.isError)
    return (
      <div role="alert" className="p-8 text-fg-muted">
        <p>{t('shell.loadFailed')}</p>
        <Button
          className="mt-3"
          size="sm"
          variant="secondary"
          onClick={() => void (boot.isError ? boot.refetch() : workspaces.refetch())}
        >
          {t('common.retry')}
        </Button>
      </div>
    );
  if (!wid) {
    if (!workspaces.data || !userId) return <FullSpinner />;
    // AUTH-02 로그인 후(또는 `/`로 들어오면) 마지막으로 보던 워크스페이스로
    const target = pickWorkspace(
      userId,
      workspaces.data.map((w) => w.id),
    );
    return target ? (
      <Navigate to={`/w/${target}`} replace />
    ) : (
      <>
        <ShellNotice />
        <Suspense fallback={<FullSpinner />}>
          <CreateWorkspaceDialog open onOpenChange={() => {}} />
        </Suspense>
      </>
    );
  }
  if (!ws || !workspaces.data) return <FullSpinner />;

  const logout = async () => {
    // NOTI-04 이 브라우저의 푸시 구독도 해제한다 (서버는 세션에 묶인 구독을 지운다)
    await import('../notifications/push').then((m) => m.disablePush());
    await api('POST', '/auth/logout').catch(() => {});
    realtime.stop();
    setSession(null);
  };
  const dialogProps = (name: Exclude<DialogName, null>) => ({
    open: dialog === name,
    onOpenChange: (o: boolean) => setDialog(o ? name : null),
  });

  return (
    <div className="flex h-app flex-col">
      {/* RT-04 연결 상태: 06 §5.1 Banner offline 변형. 영역은 늘 두고 내용만 바꾼다(낭독) */}
      <div role="alert">
        {socket.status === 'displaced' && (
          <Banner
            variant="offline"
            icon={<WifiOff size={14} />}
            className="rounded-none px-4 py-1 text-xs"
            actions={
              <Button size="sm" variant="secondary" onClick={() => realtime.reconnectManually()}>
                {t('shell.reconnect')}
              </Button>
            }
          >
            {t('shell.connectionTaken')}
          </Banner>
        )}
      </div>
      <div role="status">
        {socket.everOpened && socket.status === 'reconnecting' && (
          <Banner
            variant="offline"
            icon={<RefreshCw size={14} />}
            className="rounded-none px-4 py-1 text-xs"
          >
            {t('shell.reconnecting')}
          </Banner>
        )}
      </div>
      {/* DESK-04 업데이트 배너, DESK-02·03·05·06 셸 연동 (데스크톱 앱에서만) */}
      {IS_DESKTOP && (
        <DesktopIntegration
          workspaces={workspaces.data}
          onFocusSearch={() => searchRef.current?.focus()}
          onOpenPreferences={() => setDialog('desktopSettings')}
        />
      )}
      {/* DESK-05 웹에서 메시지 링크로 들어왔으면 데스크톱 앱에서 열기를 제안 */}
      {!IS_DESKTOP && <DesktopLinkOffer wid={wid} workspaceSlug={ws.workspace.slug} />}
      <ShellNotice />
      <p role="status" className="sr-only">
        {status}
      </p>
      <div className="flex h-10 shrink-0 items-center justify-center gap-2 bg-rail px-3">
        {narrow && (
          <IconButton
            tone="sidebar"
            size={32}
            label={t('shell.openNav')}
            aria-haspopup="dialog"
            aria-expanded={navOpen}
            icon={<MenuIcon size={18} />}
            onClick={() => {
              navRestore.current = true;
              setNavOpen(true);
            }}
          />
        )}
        <SearchBar ref={searchRef} wid={wid} shortcut={SEARCH_SHORTCUT} />
      </div>
      <div className="flex min-h-0 flex-1">
        {(!narrow || navOpen) && (
          <div
            ref={drawer}
            className={narrow ? 'fixed top-0 left-0 z-30 flex h-app w-full' : 'contents'}
            {...(narrow
              ? {
                  role: 'dialog',
                  'aria-modal': true,
                  'aria-label': t('shell.nav'),
                  'data-modal-layer': '',
                }
              : {})}
          >
            {narrow && (
              // 배경을 누르면 닫는다(키보드는 Esc·닫기 버튼)
              <div aria-hidden className="absolute inset-0 bg-rail/60" onClick={closeNav} />
            )}
            <div className={narrow ? 'relative flex h-full shadow-lg' : 'contents'}>
              <Rail
                workspaces={workspaces.data}
                activeId={wid}
                onCreate={() => setDialog('workspace')}
                onSettings={() => setDialog('settings')}
                onLogout={logout}
                onStatus={() => setDialog('status')}
                onToggleAway={() => void setManualAway(wid, !ws.manualAway).catch(() => {})}
                onDnd={() => setDialog('dnd')}
                onResumeNotifications={() =>
                  void import('../notifications/dnd').then((m) => m.clearDnd()).catch(() => {})
                }
                onNotificationSettings={() => setDialog('notifySettings')}
              />
              <Sidebar
                ws={ws}
                onCreateChannel={() => setDialog('createChannel')}
                onBrowse={() => setDialog('browse')}
                onNewDm={() => setDialog('dm')}
                onInvite={() => setDialog('invite')}
                onAdmin={(tab) => navigate(`/w/${wid}/admin?tab=${tab}`)}
                onLeave={() => setDialog('leave')}
                {...(narrow ? { onClose: closeNav } : {})}
              />
            </div>
          </div>
        )}
        <main aria-label={t('shell.main')} className="flex min-w-0 flex-1 flex-col bg-canvas">
          <Suspense fallback={<FullSpinner />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      <Suspense fallback={null}>
        {dialog === 'createChannel' && (
          <CreateChannelDialog {...dialogProps('createChannel')} wid={wid} />
        )}
        {dialog === 'browse' && <BrowseChannelsDialog {...dialogProps('browse')} wid={wid} />}
        {dialog === 'dm' && <NewDmDialog {...dialogProps('dm')} ws={ws} />}
        {dialog === 'workspace' && <CreateWorkspaceDialog {...dialogProps('workspace')} />}
        {dialog === 'dnd' && <DndDialog {...dialogProps('dnd')} />}
        {dialog === 'notifySettings' && (
          <SettingsDialog
            {...dialogProps('notifySettings')}
            wid={wid}
            workspaceName={ws.workspace.name}
            initialTab="notifications"
          />
        )}
        {/* DESK-06 메뉴 "환경설정" → 데스크톱 앱 탭 */}
        {dialog === 'desktopSettings' && (
          <SettingsDialog
            {...dialogProps('desktopSettings')}
            wid={wid}
            workspaceName={ws.workspace.name}
            initialTab="desktop"
          />
        )}
        {dialog === 'settings' && (
          <SettingsDialog
            {...dialogProps('settings')}
            wid={wid}
            workspaceName={ws.workspace.name}
          />
        )}
        {dialog === 'invite' && <InviteDialog {...dialogProps('invite')} wid={wid} />}
        {dialog === 'switcher' && <QuickSwitcher {...dialogProps('switcher')} wid={wid} />}
        {dialog === 'status' && <StatusDialog {...dialogProps('status')} />}
        {dialog === 'leave' && (
          <LeaveWorkspaceDialog
            {...dialogProps('leave')}
            wid={wid}
            workspaceName={ws.workspace.name}
          />
        )}
      </Suspense>
    </div>
  );
}

/** /w/:wid → 이 워크스페이스에서 마지막으로 보던 대화방 (없거나 접근할 수 없으면 #general) */
export function WorkspaceIndex() {
  const { wid } = useParams();
  const ws = useWorkspaces((s) => (wid ? s.byWs[wid] : undefined));
  const userId = useSession((s) => s.me?.id);
  if (!ws || !wid || !userId) return <FullSpinner />;
  const target = pickChannel(userId, wid, ws.channels);
  return target ? <Navigate to={`/w/${wid}/c/${target}`} replace /> : null;
}

/** ADM-02/WS-06 "워크스페이스에서 빠졌습니다" 같은 셸 안내. 영역은 늘 두고 내용만 바꾼다(낭독) */
function ShellNotice() {
  const notice = useShellNotice((s) => s.notice);
  const clear = useShellNotice((s) => s.clear);
  return (
    <div role="status">
      {notice && (
        <Banner
          key={notice.id}
          icon={<Info size={14} />}
          className="rounded-none px-4 py-1 text-xs"
          onDismiss={clear}
          dismissLabel={t('shell.noticeDismiss')}
        >
          {notice.text}
        </Banner>
      )}
    </div>
  );
}

function FullSpinner() {
  return (
    <div className="flex h-full items-center justify-center text-fg-muted">
      <Spinner size={24} label={t('common.loading')} />
    </div>
  );
}
