import type { ReadAllResponse } from '@weave/shared';
import { Button, Spinner } from '@weave/ui';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Outlet, useNavigate, useParams } from 'react-router';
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
import { useBootstrap, useMyWorkspaces, useResync, useSummaryRefresh } from './useWorkspaceData';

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
  | null;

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
  const [status, setStatus] = useState<string | null>(null);
  // PRES-01 활동 상태·보고 있는 대화방 보고
  useFocusReporter(wid, cid);

  useEffect(() => {
    // RT-05 다시 연결되면(또는 브라우저가 온라인이 되면) 전송 대기열을 순서대로 보낸다
    realtime.start({
      onResync: resync,
      onOpen: () => void flush(),
      onSummaryStale: refreshSummary,
    });
    const online = () => void flush();
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('online', online);
      realtime.stop();
    };
  }, []);

  // WS-02 Ctrl/Cmd + 1~9 로 워크스페이스 전환, NOTI-01 Shift+Esc 워크스페이스 전체 읽음
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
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
    if (!status) return;
    const timer = setTimeout(() => setStatus(null), 3_000);
    return () => clearTimeout(timer);
  }, [status]);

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
      <Suspense fallback={<FullSpinner />}>
        <CreateWorkspaceDialog open onOpenChange={() => {}} />
      </Suspense>
    );
  }
  if (!ws || !workspaces.data) return <FullSpinner />;

  const logout = async () => {
    await api('POST', '/auth/logout').catch(() => {});
    realtime.stop();
    setSession(null);
  };
  const dialogProps = (name: Exclude<DialogName, null>) => ({
    open: dialog === name,
    onOpenChange: (o: boolean) => setDialog(o ? name : null),
  });

  return (
    <div className="flex h-full flex-col">
      {socket.status === 'displaced' && (
        <div
          role="alert"
          className="flex items-center justify-center gap-3 bg-rail px-4 py-1 text-center text-xs text-fg-on-brand"
        >
          {t('shell.connectionTaken')}
          <Button size="sm" variant="secondary" onClick={() => realtime.reconnectManually()}>
            {t('shell.reconnect')}
          </Button>
        </div>
      )}
      {socket.everOpened && socket.status === 'reconnecting' && (
        <div role="status" className="bg-rail px-4 py-1 text-center text-xs text-fg-on-brand">
          {t('shell.reconnecting')}
        </div>
      )}
      <p role="status" className="sr-only">
        {status}
      </p>
      <div className="flex min-h-0 flex-1">
        <Rail
          workspaces={workspaces.data}
          activeId={wid}
          onCreate={() => setDialog('workspace')}
          onSettings={() => setDialog('settings')}
          onLogout={logout}
          onStatus={() => setDialog('status')}
          onToggleAway={() => void setManualAway(wid, !ws.manualAway).catch(() => {})}
        />
        <Sidebar
          ws={ws}
          onCreateChannel={() => setDialog('createChannel')}
          onBrowse={() => setDialog('browse')}
          onNewDm={() => setDialog('dm')}
          onInvite={() => setDialog('invite')}
        />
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
        {dialog === 'settings' && <SettingsDialog {...dialogProps('settings')} />}
        {dialog === 'invite' && <InviteDialog {...dialogProps('invite')} wid={wid} />}
        {dialog === 'switcher' && <QuickSwitcher {...dialogProps('switcher')} wid={wid} />}
        {dialog === 'status' && <StatusDialog {...dialogProps('status')} />}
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

function FullSpinner() {
  return (
    <div className="flex h-full items-center justify-center text-fg-muted">
      <Spinner size={24} label={t('common.loading')} />
    </div>
  );
}
