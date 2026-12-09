import type { DesktopBadgeArgs, DesktopDeepLink, WorkspaceListItemDto } from '@weave/shared';
import { Banner, Button } from '@weave/ui';
import { Download, AlertTriangle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { t } from '../../i18n';
import { dndUntil, inDnd } from '../../lib/notify';
import {
  loadDesktopInfo,
  restartToUpdate,
  setDesktopBadge,
  setDesktopDnd,
  subscribeDesktop,
  useDesktopUpdate,
} from '../../platform/desktopBridge';
import { realtime } from '../../realtime/socket';
import { railSummary, useRail, type RailSummary } from '../../stores/rail';
import { useSession } from '../../stores/session';
import { useWorkspaces, type WorkspaceState } from '../../stores/workspace';
import { notificationPath, openNotificationTarget } from '../notifications/notifier';
import { useInDnd } from '../presence/ProfileCard';
import { resolveSlug } from './SlugRedirect';

// 데스크톱 앱에서만 그린다 (WorkspaceLayout). 브리지는 platform/desktopBridge.ts를 거친다.
// DESK-02 뱃지·알림 클릭, DESK-03 트레이 방해금지, DESK-04 업데이트 배너, DESK-05 딥링크, DESK-06 메뉴 명령

/** DESK-02 모든 워크스페이스의 안 읽은 멘션 합계와 안 읽음 여부 (레일과 같은 기준) */
export function desktopBadge(
  workspaceIds: string[],
  byWs: Record<string, Pick<WorkspaceState, 'channels'>>,
  summaries: Record<string, RailSummary>,
): DesktopBadgeArgs {
  let mentionCount = 0;
  let hasUnread = false;
  for (const wid of new Set([...workspaceIds, ...Object.keys(byWs)])) {
    const s = railSummary(wid, byWs[wid], summaries);
    mentionCount += s.mentionCount;
    if (s.hasUnread) hasUnread = true;
  }
  return { mentionCount, hasUnread };
}

/** DESK-05 딥링크 → 앱 안 경로. 내 워크스페이스에 없는 slug면 null (있는지 없는지 구분하지 않는다, ADM-03) */
export function deepLinkPath(
  link: DesktopDeepLink,
  workspaces: Pick<WorkspaceListItemDto, 'id' | 'slug'>[],
): string | null {
  const ws = workspaces.find((w) => w.slug === link.workspaceSlug);
  if (!ws) return null;
  if (!link.messageId) return `/w/${ws.id}/c/${link.channelId}`;
  // 권한이 없으면 대화방·메시지 화면이 서버 404로 "찾을 수 없음"을 보여준다
  return notificationPath({
    wid: ws.id,
    channelId: link.channelId,
    messageId: link.messageId,
    threadRootId: link.threadRootId,
  });
}

/** NOTI-05 트레이 "방해금지": 켜져 있으면 수동 방해금지를 끄고, 꺼져 있으면 1시간 켠다 */
export async function toggleDndFromTray() {
  const me = useSession.getState().me;
  if (!me) return;
  // 방해금지 API는 대화상자와 같은 청크에 둔다 (초기 번들 줄이기)
  const { clearDnd, setDnd } = await import('../notifications/dnd');
  if (inDnd(me)) await clearDnd();
  else {
    const until = dndUntil('1h', me.timezone);
    if (until) await setDnd(until);
  }
}

export function DesktopIntegration({
  workspaces,
  onFocusSearch,
  onOpenPreferences,
}: {
  workspaces: WorkspaceListItemDto[] | undefined;
  onFocusSearch: () => void;
  onOpenPreferences: () => void;
}) {
  const navigate = useNavigate();
  const me = useSession((s) => s.me);
  const dnd = useInDnd(me);
  const byWs = useWorkspaces((s) => s.byWs);
  const summaries = useRail((s) => s.summaries);
  const update = useDesktopUpdate((s) => s.ready);
  /**
   * 딥링크를 열 수 없거나 트레이 방해금지가 실패했을 때 안내.
   * 같은 문구가 다시 나와도 낭독되도록 id를 바꿔 새로 그린다
   */
  const [notice, setNoticeState] = useState<{ text: string; id: number } | null>(null);
  const setNotice = (text: string | null) =>
    setNoticeState((n) => (text === null ? null : { text, id: (n?.id ?? 0) + 1 }));
  const [restart, setRestart] = useState<'idle' | 'pending' | 'failed'>('idle');
  const onRestart = () => {
    setRestart('pending');
    restartToUpdate().catch(() => setRestart('failed'));
  };

  // 최신 값을 구독 콜백에서 쓴다 (구독은 한 번만: 셸은 첫 구독에 밀린 딥링크를 넘긴다)
  const latest = useRef({ workspaces, onFocusSearch, onOpenPreferences, navigate });
  latest.current = { workspaces, onFocusSearch, onOpenPreferences, navigate };
  const pendingLink = useRef<DesktopDeepLink | null>(null);

  const openLink = (link: DesktopDeepLink) => {
    const l = latest.current;
    if (!l.workspaces) {
      pendingLink.current = link; // 워크스페이스 목록을 받으면 이어서 연다
      return;
    }
    const path = deepLinkPath(link, l.workspaces);
    if (path) {
      setNotice(null);
      void l.navigate(path);
      return;
    }
    // WS-05 목록에 없는 slug: 바꾸기 전 slug(30일)일 수 있다 → 서버에 물어 지금 워크스페이스로 연다
    resolveSlug(link.workspaceSlug)
      .then((r) => {
        const resolved = deepLinkPath({ ...link, workspaceSlug: r.slug }, [
          { id: r.workspaceId, slug: r.slug },
        ]);
        if (!resolved) throw new Error('unresolved');
        setNotice(null);
        void latest.current.navigate(resolved);
      })
      .catch(() => setNotice(t('desktop.linkNotFound')));
  };

  // NOTI-04 OS 알림 권한을 focus 프레임에 싣는다. 시스템 설정에서 바꿀 수 있으므로 창이 다시 보일 때도 확인한다
  useEffect(() => {
    const refresh = () =>
      void loadDesktopInfo().then((info) => {
        if (info) realtime.resendFocus();
      });
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  useEffect(
    () =>
      subscribeDesktop({
        onNotificationClick: (target) => openNotificationTarget(target),
        onDeepLink: (link) => openLink(link),
        onCommand: (command) => {
          const l = latest.current;
          if (command === 'focus-search') l.onFocusSearch();
          else if (command === 'open-preferences') l.onOpenPreferences();
          else if (command === 'toggle-dnd')
            void toggleDndFromTray().catch(() => setNotice(t('desktop.dndFailed')));
        },
      }),
    // 한 번만 구독한다 (값은 latest로 읽는다)
    [],
  );

  useEffect(() => {
    if (workspaces && pendingLink.current) {
      const link = pendingLink.current;
      pendingLink.current = null;
      openLink(link);
    }
    // 목록이 도착했을 때만
  }, [workspaces]);

  useEffect(() => {
    setDesktopBadge(desktopBadge(workspaces?.map((w) => w.id) ?? [], byWs, summaries));
  }, [workspaces, byWs, summaries]);

  useEffect(() => setDesktopDnd(dnd), [dnd]);

  return (
    <div role="status">
      {notice && (
        <Banner
          key={notice.id}
          variant="warning"
          icon={<AlertTriangle size={14} />}
          className="rounded-none px-4 py-1 text-xs"
          onDismiss={() => setNotice(null)}
          dismissLabel={t('common.close')}
        >
          {notice.text}
        </Banner>
      )}
      {update && (
        <Banner
          icon={<Download size={14} />}
          className="rounded-none px-4 py-1 text-xs"
          actions={
            <Button size="sm" loading={restart === 'pending'} onClick={onRestart}>
              {restart === 'failed' ? t('common.retry') : t('desktop.restartToUpdate')}
            </Button>
          }
        >
          {t('desktop.updateReady', { version: update.version })}
          {restart === 'failed' && (
            <p className="mt-1 text-fg-danger">{t('desktop.restartFailed')}</p>
          )}
        </Banner>
      )}
    </div>
  );
}
