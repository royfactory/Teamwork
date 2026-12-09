import type { Editor } from '@weave/editor';
import type { ChannelDto, ChannelMemberDto, Doc, MessageDto, ReadStateDto } from '@weave/shared';
import {
  Button,
  DateDivider,
  Dialog,
  IconButton,
  Menu,
  NewMessagesDivider,
  Spinner,
} from '@weave/ui';
import { BellOff, Hash, Info, Lock, Moon, MoreVertical, Users } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { updateChannelPrefs } from '../../api/channelPrefs';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from '../../api/client';
import { qk } from '../shell/useWorkspaceData';
import { errorText, t } from '../../i18n';
import { dayLabel, timeLabel } from '../../lib/format';
import { useInDnd } from '../presence/ProfileCard';
import { rememberLocation } from '../../lib/lastLocation';
import { conversationName, displayName } from '../../lib/names';
import { readTarget } from '../../lib/readTarget';
import { rememberVisit } from '../../lib/quickSwitch';
import { buildTimeline } from '../../lib/timeline';
import { inTimeline } from '../../stores/messages';
import { useSession } from '../../stores/session';
import { draftKey, useWorkspaces, type WsUser } from '../../stores/workspace';
import { MessageList, type ListItem, type MessageListHandle } from './MessageList';
import { JoinedRow, MessageRow, PendingRow } from './MessageRow';
import { MessageContext } from './MessageContext';
import { useChannelMessages } from './useChannelMessages';
import { useMessageCtxValue } from './useMessageCtxValue';
import { useSend } from './useSend';
import { DropOverlay, useFileDrop } from '../files/FileDropZone';
import { appUrl } from '../../lib/basePath';
import { noteReadOnlyError, readOnlyNotice, readOnlyReasonOf } from '../../lib/readOnly';

// 작성기(Tiptap·ProseMirror)는 따로 불러온다: 메시지 목록이 먼저 그려진다
const ComposerBox = lazy(() => import('./ComposerBox').then((m) => ({ default: m.ComposerBox })));
const ChannelDetailsDialog = lazy(() =>
  import('../dialogs/ChannelDetailsDialog').then((m) => ({ default: m.ChannelDetailsDialog })),
);
const ThreadPanel = lazy(() =>
  import('../thread/ThreadPanel').then((m) => ({ default: m.ThreadPanel })),
);
const AddDmMembersDialog = lazy(() =>
  import('../dialogs/AddDmMembersDialog').then((m) => ({ default: m.AddDmMembersDialog })),
);

const EMPTY: never[] = [];
/** 06 §4.5 점프 강조: 2초 유지 후 1초에 걸쳐 사라진다 (사라지는 전환은 MessageItem이 맡는다) */
const HIGHLIGHT_MS = 2_000;

export function ChannelView() {
  const { wid, cid } = useParams() as { wid: string; cid: string };
  const ws = useWorkspaces((s) => s.byWs[wid]);
  const sidebar = ws?.channels[cid];
  const [preview, setPreview] = useState<ChannelDto | null>(null);
  const [notFound, setNotFound] = useState(false);

  // 사이드바에 없는 대화방(미리보기·링크)은 서버에서 정보를 받는다 (CH-03)
  useEffect(() => {
    setPreview(null);
    setNotFound(false);
    if (sidebar) return;
    api<ChannelDto>('GET', `/workspaces/${wid}/channels/${cid}`)
      .then(setPreview)
      .catch(() => setNotFound(true));
  }, [wid, cid, !!sidebar]);

  if (notFound) return <p className="p-8 text-fg-muted">{t('channel.notFound')}</p>;
  const channel = sidebar ?? preview;
  if (!ws || !channel) return <CenterSpinner />;
  return <ChannelBody key={cid} wid={wid} cid={cid} isMember={!!sidebar} channel={channel} />;
}

function ChannelBody({
  wid,
  cid,
  isMember,
  channel,
}: {
  wid: string;
  cid: string;
  isMember: boolean;
  channel: ChannelDto;
}) {
  const ws = useWorkspaces((s) => s.byWs[wid])!;
  const tz = useSession((s) => s.me?.timezone) ?? 'Asia/Seoul';
  const navigate = useNavigate();
  const loc = useLocation();
  const [params, setParams] = useSearchParams();
  const linkedId = params.get('m');
  const me = ws.me.userId;
  const side = ws.channels[cid];
  // 들어온 순간의 읽음 위치로 "새 메시지" 구분선 위치를 고정한다 (MSG-08). "안 읽음으로 표시"하면 옮긴다
  const [firstUnreadSeq, setFirstUnreadSeq] = useState<number | null>(() =>
    side && side.hasUnread ? side.lastReadSeq + 1 : null,
  );
  // 링크로 들어왔으면 그 메시지 위치를 알 때까지 첫 페이지를 미룬다
  const [jumping, setJumping] = useState(() => !!linkedId);
  const { list, error, loadOlder, loadNewer, loadingOlder, jumpTo, loadLatest, retryLoad } =
    useChannelMessages(wid, cid, firstUnreadSeq, !jumping);
  // THR-01 스레드 답글 중 "채널에도 보내기"하지 않은 것은 대화방 목록에 그리지 않는다
  const allPending = ws.pending[cid] ?? EMPTY;
  const pending = useMemo(
    () => allPending.filter((p) => !p.threadRootId || p.alsoSendToChannel),
    [allPending],
  );
  const { send, retry, discard } = useSend(wid, cid, me);
  // MSG-03 자동완성: 대화방 멤버 먼저 (DM은 dmUserIds, 채널은 멤버 목록)
  const membersQ = useQuery({
    queryKey: qk.members(wid, cid),
    queryFn: () => api<ChannelMemberDto[]>('GET', `/workspaces/${wid}/channels/${cid}/members`),
    enabled: isMember && (channel.type === 'public' || channel.type === 'private'),
    staleTime: 60_000,
  });
  const memberIds = useMemo<ReadonlySet<string> | null>(() => {
    if (channel.dmUserIds) return new Set(channel.dmUserIds);
    return membersQ.data ? new Set(membersQ.data.map((m) => m.userId)) : null;
  }, [channel.dmUserIds, membersQ.data]);
  // THR-01 ?thread=<rootId> 이면 오른쪽 스레드 패널
  const threadId = params.get('thread');
  const closeThread = useCallback(
    () =>
      setParams(
        (p) => {
          p.delete('thread');
          return p;
        },
        { replace: true },
      ),
    [setParams],
  );
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<MessageDto | null>(null);
  const [dialog, setDialog] = useState<'details' | 'addPeople' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // CH-06 읽기 전용 1:1 DM (서버 값, channel.updated로 실시간 반영)
  const readOnly = readOnlyReasonOf(channel);
  const msgCtx = useMessageCtxValue(wid, { isMember, onError: setNotice, readOnly: !!readOnly });
  // 편집 중에 읽기 전용이 되면 편집을 닫는다 (저장해도 서버가 거절한다)
  useEffect(() => {
    if (readOnly) setEditing(null);
  }, [readOnly]);
  const [info, setInfo] = useState<string | null>(null);
  // null: 목록이 처음 위치를 잡기 전(모름). 이때는 자동 읽음 처리도, 점프 버튼도 하지 않는다
  const [atBottom, setAtBottom] = useState<boolean | null>(null);
  const [unseen, setUnseen] = useState(0);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  // "여기부터 안 읽음으로 표시" 뒤에는 보고 있어도 자동으로 읽음 처리하지 않는다(Esc나 전송으로 다시 읽음)
  const [autoReadPaused, setAutoReadPaused] = useState(false);
  const listRef = useRef<MessageListHandle>(null);
  const composer = useRef<Editor | null>(null);
  const setComposer = useCallback((e: Editor | null) => {
    composer.current = e;
  }, []);
  const name = conversationName(channel, ws.users, me);
  const isDm = channel.type === 'dm' || channel.type === 'group_dm';
  const archived = channel.archivedAt !== null;
  const rawItems = list?.items ?? EMPTY;
  const items = useMemo(() => rawItems.filter(inTimeline), [rawItems]);
  const rows = useMemo(
    () => buildTimeline(items, pending, { timeZone: tz, firstUnreadSeq, me }),
    [items, pending, tz, firstUnreadSeq, me],
  );
  const listItems = useMemo<ListItem[]>(() => [{ kind: 'top', key: 'top' }, ...rows], [rows]);
  const lastSeq = items.at(-1)?.seq ?? 0;

  // 편집용 작성기를 미리 불러 둔다: ↑로 편집을 시작하자마자 입력이 편집창으로 가도록 (MSG-05)
  useEffect(() => {
    void import('./EditComposer');
  }, []);

  // AUTH-02 / WS-02 마지막으로 보던 대화방 기억
  const userId = useSession((s) => s.me?.id);
  useEffect(() => {
    if (userId) {
      rememberLocation(userId, wid, cid);
      rememberVisit(userId, wid, cid); // SRCH-03 최근 방문
    }
  }, [userId, wid, cid]);

  // ── MSG-09 메시지 링크 (?m=<id>): 메시지를 찾아 앞뒤를 불러오고, 가운데로 스크롤한 뒤 잠시 강조
  useEffect(() => {
    if (!linkedId) return;
    let cancelled = false;
    const done = () => {
      setJumping(false);
      setParams(
        (p) => {
          p.delete('m');
          return p;
        },
        { replace: true },
      );
    };
    const loaded = useWorkspaces.getState().byWs[wid]?.messages[cid]?.items ?? [];
    if (loaded.some((m) => m.id === linkedId)) {
      setFocusId(linkedId);
      done();
      return;
    }
    api<MessageDto>('GET', `/workspaces/${wid}/messages/${linkedId}`)
      .then(async (m) => {
        if (cancelled) return;
        const target = m.threadRootId ?? m.id;
        if (m.channelId !== cid) {
          navigate(`/w/${wid}/c/${m.channelId}?m=${target}`, { replace: true });
          return;
        }
        const seq = m.threadRootId
          ? (await api<MessageDto>('GET', `/workspaces/${wid}/messages/${target}`)).seq
          : m.seq;
        await jumpTo(seq);
        if (cancelled) return;
        setFocusId(target);
        done();
      })
      .catch((e) => {
        if (cancelled) return;
        setNotice(
          e instanceof ApiError && e.status === 404 ? t('channel.jumpNotFound') : errorText(e),
        );
        done();
      });
    return () => {
      cancelled = true;
    };
    // location.key: 같은 링크를 다시 눌러도 다시 이동한다
  }, [linkedId, loc.key]);

  const onFocused = useCallback((id: string) => {
    setFocusId(null);
    setHighlightId(id);
  }, []);
  useEffect(() => {
    if (!highlightId) return;
    const timer = setTimeout(() => setHighlightId(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlightId]);

  // 아래에 있지 않을 때 새로 온 다른 사람 메시지 수 + 스크린리더 알림
  const seenSeq = useRef(lastSeq);
  const [announcement, setAnnouncement] = useState('');
  const announced = useRef(lastSeq);
  useEffect(() => {
    if (atBottom) {
      seenSeq.current = lastSeq;
      setUnseen(0);
    } else
      setUnseen(
        items.filter((m) => m.seq > seenSeq.current && m.userId !== me && m.kind === 'user').length,
      );
    const fresh = items.filter(
      (m) => m.seq > announced.current && m.userId !== me && m.kind === 'user',
    );
    announced.current = Math.max(announced.current, lastSeq);
    const latest = fresh.at(-1);
    if (latest)
      setAnnouncement(
        `${displayName(ws.users[latest.userId!])}: ${latest.contentText.slice(0, 200)}`,
      );
  }, [lastSeq, atBottom, items, me, ws.users]);

  // 안 읽은 곳 근처(around)부터 불러왔는데 뒤가 더 있고 화면이 맨 아래라면 스크롤 없이도 이어 받는다
  useEffect(() => {
    if (atBottom && list?.hasMoreAfter) void loadNewer();
  }, [atBottom, list?.hasMoreAfter, list?.items.length, loadNewer]);

  // ── 읽음 처리: 맨 아래를 보고 있고 창에 포커스가 있으면 (NOTI-01)
  const markRead = useCallback(
    (seq: number) => {
      const c = useWorkspaces.getState().byWs[wid]?.channels[cid];
      if (!c || seq <= c.lastReadSeq) return;
      useWorkspaces.getState().setReadState(wid, cid, seq);
      void api<ReadStateDto>('POST', `/workspaces/${wid}/channels/${cid}/read`, { seq })
        .then((r) => useWorkspaces.getState().setReadState(wid, cid, r.lastReadSeq, r.mentionCount))
        .catch(() => {});
    },
    [wid, cid],
  );
  // NOTI-01 "화면에 보이는 마지막 메시지까지 읽음": 위치가 확정된 뒤(atBottom !== null) 창에 포커스가 있으면
  // 보이는 메시지 중 가장 큰 seq까지 읽음 처리한다(앞으로만). 맨 아래(끝까지 불러옴)면 대화방의 lastSeq까지.
  // "새 메시지" 구분선은 들어온 순간 기준으로 고정이라 여기서 움직이지 않는다
  const [visibleSeq, setVisibleSeq] = useState(0);
  const canAutoRead = isMember && atBottom !== null && !autoReadPaused;
  const target = useCallback(() => {
    const st = useWorkspaces.getState().byWs[wid];
    return readTarget({
      atBottom,
      hasMoreAfter: st?.messages[cid]?.hasMoreAfter ?? true,
      channelLastSeq: st?.channels[cid]?.lastSeq ?? 0,
      visibleSeq,
    });
  }, [wid, cid, atBottom, visibleSeq]);
  useEffect(() => {
    if (!canAutoRead || !list || !document.hasFocus()) return;
    const timer = setTimeout(() => markRead(target()), 300);
    return () => clearTimeout(timer);
  }, [canAutoRead, list, lastSeq, side?.lastSeq, visibleSeq, target, markRead]);
  // 창이 나중에 포커스를 받는 경우: focus 이벤트가 항상 오지는 않으므로 안 읽은 메시지가 있는 동안 주기적으로 확인한다
  const hasUnread = !!side?.hasUnread;
  useEffect(() => {
    if (!canAutoRead || !hasUnread) return;
    const check = () => {
      if (document.hasFocus()) markRead(target());
    };
    window.addEventListener('focus', check);
    const timer = setInterval(check, 1_000);
    return () => {
      window.removeEventListener('focus', check);
      clearInterval(timer);
    };
  }, [canAutoRead, hasUnread, markRead, target]);

  // NOTI-01 "여기부터 안 읽음으로 표시": 읽음 위치를 seq - 1로 되돌린다(멘션 수는 복원하지 않는다)
  const markUnread = useCallback(
    (m: MessageDto) => {
      setAutoReadPaused(true);
      setFirstUnreadSeq(m.seq);
      setInfo(t('channel.markedUnread'));
      useWorkspaces.getState().setReadState(wid, cid, m.seq - 1, undefined, true);
      void api<ReadStateDto>('POST', `/workspaces/${wid}/channels/${cid}/unread`, { seq: m.seq })
        .then((r) =>
          useWorkspaces.getState().setReadState(wid, cid, r.lastReadSeq, r.mentionCount, true),
        )
        .catch((e) => setNotice(errorText(e)));
    },
    [wid, cid],
  );

  const jumpToLatest = () => {
    if (list?.hasMoreAfter) void loadLatest().then(() => listRef.current?.scrollToBottom());
    else listRef.current?.scrollToBottom();
    setAtBottom(true);
  };

  // ── 편집·삭제 (MSG-05, MSG-06)
  const editLast = useCallback(() => {
    const cur = useWorkspaces.getState().byWs[wid]?.messages[cid]?.items ?? [];
    const last = [...cur]
      .reverse()
      .find((m) => m.userId === me && m.kind === 'user' && !m.deletedAt);
    if (last) setEditing(last.id);
  }, [wid, cid, me]);
  const saveEdit = useCallback(
    async (m: MessageDto, doc: Doc) => {
      try {
        const updated = await api<MessageDto>('PATCH', `/workspaces/${wid}/messages/${m.id}`, {
          contentJson: doc,
        });
        useWorkspaces.getState().upsertMessage(wid, updated);
        setEditing(null);
        composer.current?.commands.focus();
      } catch (e) {
        noteReadOnlyError(wid, cid, e);
        setNotice(errorText(e));
      }
    },
    [wid, cid],
  );
  const editDone = useCallback(() => {
    setEditing(null);
    composer.current?.commands.focus();
  }, []);
  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await api('DELETE', `/workspaces/${wid}/messages/${deleting.id}`);
    } catch (e) {
      setNotice(errorText(e));
    }
    setDeleting(null);
  };
  // MSG-09 링크로 들어오면 위의 ?m= 처리와 같은 주소
  const copyLink = useCallback(
    (m: MessageDto) => void navigator.clipboard?.writeText(appUrl(`/w/${wid}/c/${cid}?m=${m.id}`)),
    [wid, cid],
  );
  const onEdit = useCallback((m: MessageDto) => setEditing(m.id), []);

  // Esc: 이 대화방 모두 읽음 (NOTI-01). Shift+Esc는 워크스페이스 전체(WorkspaceLayout)
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Escape' || e.shiftKey || editing || e.nativeEvent.isComposing) return;
    setAutoReadPaused(false);
    setInfo(null);
    markRead(side?.lastSeq ?? lastSeq);
  };

  const otherDmUser = isDm
    ? ws.users[(channel.dmUserIds ?? []).find((u) => u !== me) ?? me]
    : undefined;
  const isSelfDm = isDm && (channel.dmUserIds ?? []).every((u) => u === me);
  const muted = !!side?.muted;
  const isAdmin = ws.me.role !== 'member';
  // FILE-01 대화방 화면 전체가 드롭 영역 (이 대화방 작성기로 올린다)
  const drop = useFileDrop(wid, draftKey(cid, null), isMember && !archived && !readOnly);

  const renderItem = (it: ListItem) => {
    switch (it.kind) {
      case 'top':
        return loadingOlder ? (
          <p className="py-2 text-center text-xs text-fg-subtle">{t('channel.loadOlder')}</p>
        ) : list && !list.hasMoreBefore ? (
          <div className="px-5 pt-8 pb-4">
            <p className="text-2xl font-bold text-fg">
              {channel.type === 'public' || channel.type === 'private'
                ? t('channel.start', { name })
                : otherDmUser?.id === me
                  ? t('channel.startSelf')
                  : t('channel.startDm', { name })}
            </p>
            {channel.purpose && <p className="mt-1 text-fg-muted">{channel.purpose}</p>}
            {/* UX-02 새 채널 빈 화면: 멤버 추가로 이끈다 */}
            {!isDm && isMember && !archived && items.every((m) => m.kind === 'system') && (
              <div className="mt-3 flex items-center gap-3">
                <p className="text-sm text-fg-muted">{t('channel.emptyHint')}</p>
                <Button size="sm" variant="secondary" onClick={() => setDialog('details')}>
                  {t('channel.addMembersCta')}
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="h-2" />
        );
      case 'day':
        return <DateDivider label={dayLabel(it.iso, tz)} />;
      case 'new':
        return (
          <div data-new-divider>
            <NewMessagesDivider label={t('channel.newMessages')} />
          </div>
        );
      case 'pending':
        return (
          <PendingRow
            p={it.pending}
            grouped={it.grouped}
            users={ws.users}
            timeZone={tz}
            onRetry={() => retry(it.pending)}
            onDiscard={() => discard(it.pending)}
          />
        );
      case 'joined':
        return (
          <JoinedRow messages={it.messages} userIds={it.userIds} users={ws.users} timeZone={tz} />
        );
      case 'message':
        return (
          <MessageRow
            message={it.message}
            grouped={it.grouped}
            users={ws.users}
            me={me}
            timeZone={tz}
            canDelete={it.message.userId === me || isAdmin}
            canMarkUnread={isMember}
            editing={editing === it.message.id}
            highlighted={highlightId === it.message.id}
            onEdit={onEdit}
            onEditDone={editDone}
            onSaveEdit={saveEdit}
            onDelete={setDeleting}
            onCopyLink={copyLink}
            onMarkUnread={markUnread}
          />
        );
    }
  };

  return (
    <MessageContext.Provider value={msgCtx}>
      <div className="flex min-h-0 min-w-0 flex-1">
        <section
          aria-label={name}
          className="relative flex min-h-0 min-w-0 flex-1 flex-col"
          onKeyDown={onKeyDown}
          {...drop.handlers}
        >
          <DropOverlay show={drop.dragging} />
          <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-5 max-md:gap-2 max-md:px-3">
            <span className="text-fg-muted">
              {channel.type === 'private' ? (
                <>
                  <Lock size={16} aria-hidden />
                  <span className="sr-only">{t('channel.private')}</span>
                </>
              ) : channel.type === 'public' ? (
                <Hash size={16} />
              ) : (
                <Users size={16} />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="flex items-center gap-1.5 truncate text-lg font-bold text-fg">
                {name}
                {muted && (
                  <span className="text-fg-subtle">
                    <BellOff size={14} aria-hidden />
                    <span className="sr-only">{t('sidebar.muted')}</span>
                  </span>
                )}
              </h2>
              {channel.topic && <p className="truncate text-xs text-fg-muted">{channel.topic}</p>}
            </div>
            <span className="text-xs whitespace-nowrap text-fg-muted max-md:hidden">
              {t('channel.header.members', { count: channel.memberCount })}
            </span>
            {!isDm && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDialog('details')}
                aria-haspopup="dialog"
              >
                <Info size={15} aria-hidden />{' '}
                <span className="max-md:sr-only">{t('channel.header.details')}</span>
              </Button>
            )}
            {isMember && (
              <Menu
                label={t('channel.menu')}
                trigger={<IconButton label={t('channel.menu')} icon={<MoreVertical size={16} />} />}
                items={[
                  {
                    key: 'mute',
                    label: muted ? t('channel.unmute') : t('channel.mute'),
                    onSelect: () =>
                      void updateChannelPrefs(wid, cid, { muted: !muted }).catch((e) =>
                        setNotice(errorText(e)),
                      ),
                  },
                  'separator' as const,
                  // NOTI-03 대화방별 알림: 기본값(워크스페이스 설정) / 모든 메시지 / 멘션만 / 끄기
                  ...(['default', 'all', 'mentions', 'none'] as const).map((n) => ({
                    key: `notify-${n}`,
                    label: t(`channel.notify.${n}`),
                    checked: (side?.notify ?? 'default') === n,
                    onSelect: () =>
                      void updateChannelPrefs(wid, cid, { notify: n }).catch((e) =>
                        setNotice(errorText(e)),
                      ),
                  })),
                  ...(isDm && !isSelfDm && !archived
                    ? [
                        'separator' as const,
                        {
                          key: 'add',
                          label: t('channel.addPeople'),
                          onSelect: () => setDialog('addPeople'),
                        },
                      ]
                    : []),
                ]}
              />
            )}
          </header>

          {notice && (
            <div
              role="alert"
              className="flex items-center justify-between bg-highlight px-5 py-2 text-sm text-fg"
            >
              {notice}
              <Button size="sm" variant="ghost" onClick={() => setNotice(null)}>
                {t('common.close')}
              </Button>
            </div>
          )}
          {info && (
            <div
              role="status"
              className="flex items-center justify-between bg-mention px-5 py-2 text-sm text-fg"
            >
              {info}
              <Button size="sm" variant="ghost" onClick={() => setInfo(null)}>
                {t('common.close')}
              </Button>
            </div>
          )}

          {error ? (
            <div role="alert" className="min-h-0 flex-1 p-8 text-fg-muted">
              <p>
                {t('channel.loadFailed')} {errorText(error)}
              </p>
              <Button
                className="mt-3"
                size="sm"
                variant="secondary"
                onClick={() => void retryLoad()}
              >
                {t('common.retry')}
              </Button>
            </div>
          ) : !list ? (
            <div className="min-h-0 flex-1">
              <CenterSpinner />
            </div>
          ) : (
            <MessageList
              ref={listRef}
              label={name}
              items={listItems}
              timeZone={tz}
              hasMoreBefore={list.hasMoreBefore}
              hasMoreAfter={list.hasMoreAfter}
              focusId={focusId}
              onFocused={onFocused}
              onAtBottomChange={setAtBottom}
              onNearTop={loadOlder}
              onNearBottom={loadNewer}
              onVisibleSeq={setVisibleSeq}
              renderItem={renderItem}
              announcement={announcement}
            />
          )}

          {atBottom === false && (
            <div className="pointer-events-none relative">
              <Button
                className="pointer-events-auto absolute -top-12 left-1/2 -translate-x-1/2 rounded-full shadow-md"
                size="sm"
                onClick={jumpToLatest}
              >
                {unseen > 0
                  ? t('channel.jumpToLatest', { count: unseen })
                  : t('channel.jumpToLatestNone')}
              </Button>
            </div>
          )}

          <footer className="shrink-0 px-5 pb-4 max-md:px-2 max-md:pb-2">
            {archived ? (
              <p className="rounded-lg border border-line bg-subtle p-3 text-sm text-fg-muted">
                {t('channel.archived')}
              </p>
            ) : isMember && readOnly ? (
              // CH-06 작성기 대신 안내. 상태가 바뀌면 낭독한다
              <p
                role="status"
                className="flex items-center gap-2 rounded-lg border border-line bg-subtle p-3 text-sm text-fg-muted"
              >
                <Lock size={14} aria-hidden className="shrink-0" />
                {readOnlyNotice(readOnly)}
              </p>
            ) : !isMember ? (
              <div className="flex items-center justify-between rounded-lg border border-line bg-subtle p-3">
                <p className="text-sm text-fg-muted">{t('channel.preview', { name })}</p>
                <Button
                  onClick={async () => {
                    try {
                      const c = await api<ChannelDto>(
                        'POST',
                        `/workspaces/${wid}/channels/${cid}/join`,
                      );
                      useWorkspaces.getState().upsertChannel(wid, {
                        ...c,
                        lastReadSeq: c.lastSeq,
                        lastUnreadSeq: c.lastSeq,
                      });
                    } catch (e) {
                      setNotice(errorText(e));
                    }
                  }}
                >
                  {t('channel.join')}
                </Button>
              </div>
            ) : (
              <>
                {otherDmUser && !isSelfDm && channel.type === 'dm' && (
                  <DmDndNotice
                    user={otherDmUser}
                    timeZone={ws.users[me]?.timezone ?? 'Asia/Seoul'}
                  />
                )}
                <Suspense fallback={<ComposerPlaceholder />}>
                  <ComposerBox
                    ariaLabel={t('composer.label')}
                    placeholder={
                      isDm
                        ? t('composer.placeholderDm', { name })
                        : t('composer.placeholder', { name })
                    }
                    editorRef={setComposer}
                    wid={wid}
                    channel={channel}
                    memberIds={memberIds}
                    onSend={(doc, o) => {
                      send(doc, o);
                      setAutoReadPaused(false);
                      setInfo(null);
                      jumpToLatest();
                    }}
                    onArrowUpEmpty={editLast}
                  />
                </Suspense>
              </>
            )}
          </footer>

          <Dialog
            open={!!deleting}
            onOpenChange={(o) => !o && setDeleting(null)}
            title={t('message.deleteTitle')}
            description={t('message.deleteBody')}
            closeLabel={t('common.close')}
            footer={
              <>
                <Button variant="secondary" onClick={() => setDeleting(null)}>
                  {t('common.cancel')}
                </Button>
                <Button variant="danger" onClick={confirmDelete}>
                  {t('message.delete')}
                </Button>
              </>
            }
          >
            {deleting && (
              <p className="rounded-md bg-subtle p-3 text-sm text-fg-muted">
                {deleting.contentText.slice(0, 200)}
              </p>
            )}
          </Dialog>
          <Suspense fallback={null}>
            {!isDm && dialog === 'details' && (
              <ChannelDetailsDialog
                open
                onOpenChange={(o) => setDialog(o ? 'details' : null)}
                wid={wid}
                channel={channel}
                isMember={isMember}
              />
            )}
            {isDm && dialog === 'addPeople' && (
              <AddDmMembersDialog
                open
                onOpenChange={(o) => setDialog(o ? 'addPeople' : null)}
                ws={ws}
                channel={channel}
              />
            )}
          </Suspense>
        </section>
        {threadId && (
          <Suspense fallback={null}>
            <ThreadPanel
              key={threadId}
              wid={wid}
              channel={channel}
              rootId={threadId}
              isMember={isMember}
              memberIds={memberIds}
              onClose={closeThread}
            />
          </Suspense>
        )}
      </div>
    </MessageContext.Provider>
  );
}

/** 작성기를 불러오는 동안 같은 높이를 잡아 둔다(화면이 튀지 않게) */
function ComposerPlaceholder() {
  return (
    <div
      aria-busy="true"
      className="flex h-[118px] items-center justify-center rounded-lg border border-line-strong bg-canvas text-fg-muted"
    >
      <Spinner size={16} label={t('common.loading')} />
    </div>
  );
}

function CenterSpinner() {
  return (
    <div className="flex flex-1 items-center justify-center p-8 text-fg-muted">
      <Spinner size={20} label={t('common.loading')} />
    </div>
  );
}

/** NOTI-05 DM 상대가 방해금지 중이면 작성기 위에 알린다 (보낼 수는 있다, 알림만 가지 않는다) */
function DmDndNotice({ user, timeZone }: { user: WsUser; timeZone: string }) {
  const dnd = useInDnd(user);
  if (!dnd || !user.dndUntil) return null;
  return (
    <p className="mb-2 flex items-center gap-2 rounded-md bg-subtle px-3 py-1.5 text-xs text-fg-muted">
      <Moon size={12} aria-hidden />
      {t('dnd.dmNotice', { name: displayName(user), time: timeLabel(user.dndUntil, timeZone) })}
    </p>
  );
}
