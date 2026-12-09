import type { Editor } from '@weave/editor';
import type {
  ChannelDto,
  Doc,
  ListRepliesResponse,
  MessageDto,
  ThreadFollowDto,
  ThreadReadStateDto,
} from '@weave/shared';
import {
  Button,
  cn,
  Dialog,
  IconButton,
  NARROW_QUERY,
  Spinner,
  useMediaQuery,
  useModalLayer,
} from '@weave/ui';
import { ArrowLeft, Lock, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { conversationName } from '../../lib/names';
import { draftKey, useWorkspaces } from '../../stores/workspace';
import { DropOverlay, useFileDrop } from '../files/FileDropZone';
import { MessageContext } from '../channel/MessageContext';
import { MessageRow, PendingRow } from '../channel/MessageRow';
import { handleRowNavigation } from '../channel/rowNavigation';
import { useMessageCtxValue } from '../channel/useMessageCtxValue';
import { displayName } from '../../lib/names';
import { useSend } from '../channel/useSend';
import { appUrl } from '../../lib/basePath';
import { noteReadOnlyError, readOnlyNotice, readOnlyReasonOf } from '../../lib/readOnly';

const ComposerBox = lazy(() =>
  import('../channel/ComposerBox').then((m) => ({ default: m.ComposerBox })),
);
const EMPTY: never[] = [];

/**
 * THR-01 오른쪽 스레드 패널 (06 §4.2 400px): 루트 + 답글 + 답글 입력창(THR-03 채널에도 보내기),
 * THR-04 팔로우, THR-05 보고 있으면 읽음 처리. 답글도 서식·멘션·리액션·편집·삭제가 같다
 */
export function ThreadPanel({
  wid,
  channel,
  rootId,
  isMember,
  memberIds,
  onClose,
}: {
  wid: string;
  channel: ChannelDto;
  rootId: string;
  isMember: boolean;
  memberIds: ReadonlySet<string> | null;
  onClose: () => void;
}) {
  const ws = useWorkspaces((s) => s.byWs[wid])!;
  const thread = ws.threads[rootId];
  const me = ws.me.userId;
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<MessageDto | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // UX-04 768px 미만: 전체 화면 시트. 뒤 화면은 inert, Tab은 패널 안에서 돈다.
  // Esc·포커스 복귀는 패널이 직접 처리한다(아래). 이 훅이 먼저 정리되어야(inert 해제) 복귀가 된다
  const narrow = useMediaQuery(NARROW_QUERY);
  const panel = useRef<HTMLElement>(null);
  useModalLayer(panel, { active: narrow, initialFocus: heading, restoreFocus: false });
  // 닫으면 패널을 연 요소(스레드 답장 버튼, 요약 등)로 포커스를 돌린다
  const opener = useRef<HTMLElement | null>(
    typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null),
  );
  useEffect(
    () => () => {
      const el = opener.current;
      if (el && el !== document.body && el.isConnected) {
        el.focus();
        return;
      }
      // 연 요소가 없으면(메시지 링크·주소로 바로 열었을 때) 포커스가 <body>로 가지 않게
      // 대화방 작성기, 없으면(보관·미리보기·읽기 전용) 대화방 제목으로 옮긴다
      const composer = document.querySelector<HTMLElement>(
        `[role="textbox"][aria-label="${t('composer.label')}"]`,
      );
      if (composer) {
        composer.focus();
        return;
      }
      const heading = document.querySelector<HTMLElement>('main section h2');
      if (heading) {
        if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
        heading.focus();
      }
    },
    [],
  );
  const composer = useRef<Editor | null>(null);
  const readOnly = readOnlyReasonOf(channel);
  const ctx = useMessageCtxValue(wid, { isMember, onError: setNotice, readOnly: !!readOnly });
  useEffect(() => {
    if (readOnly) setEditing(null);
  }, [readOnly]);
  const { send, retry, discard } = useSend(wid, channel.id, me, rootId);
  const allPending = ws.pending[channel.id] ?? EMPTY;
  const pending = useMemo(
    () => allPending.filter((p) => p.threadRootId === rootId),
    [allPending, rootId],
  );
  const path = `/workspaces/${wid}/messages/${rootId}/replies`;

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setError(null);
    api<ListRepliesResponse>('GET', path)
      .then((page) => !cancelled && useWorkspaces.getState().setThread(wid, page, 'replace'))
      .catch((e) => !cancelled && setError(errorText(e)));
    return () => {
      cancelled = true;
    };
  }, [wid, path, attempt]);

  const loadOlder = async () => {
    const first = thread?.replies[0];
    if (!thread?.hasMoreBefore || !first) return;
    setLoadingOlder(true);
    try {
      const page = await api<ListRepliesResponse>('GET', `${path}?before=${first.seq}`);
      useWorkspaces.getState().setThread(wid, page, 'older');
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      setLoadingOlder(false);
    }
  };

  // 새 답글이 오면 아래로 (답글 수가 적어 가상 스크롤 없이 그린다)
  const count = (thread?.replies.length ?? 0) + pending.length;
  useEffect(() => {
    const el = scroller.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120)
      el.scrollTop = el.scrollHeight;
  }, [count]);
  useEffect(() => {
    const el = scroller.current;
    if (el && thread) el.scrollTop = el.scrollHeight;
  }, [!!thread]);

  // 스크린리더: 다른 사람의 새 답글만 "이름: 내용"으로 알린다 (목록은 aria-live off, 대화방과 같은 패턴)
  const [announcement, setAnnouncement] = useState('');
  const announced = useRef<number | null>(null);
  useEffect(() => {
    if (!thread) return;
    const replies = thread.replies;
    const top = replies.at(-1)?.seq ?? 0;
    if (announced.current === null) {
      announced.current = top;
      return;
    }
    const fresh = replies.filter(
      (r) => r.seq > announced.current! && r.userId !== me && r.kind === 'user',
    );
    announced.current = Math.max(announced.current, top);
    const latest = fresh.at(-1);
    if (latest)
      setAnnouncement(
        `${displayName(ws.users[latest.userId!])}: ${latest.contentText.slice(0, 200)}`,
      );
  }, [thread?.replies, me, ws.users]);

  // 작성기가 없으면(보관·비멤버·삭제된 루트) 제목으로 포커스
  // CH-06 읽기 전용 DM이면 답글 입력창 대신 안내
  const canReply =
    isMember && !channel.archivedAt && !readOnly && !!thread?.root && !thread.root.deletedAt;
  // FILE-01 스레드 패널 전체가 이 스레드 작성기의 드롭 영역
  const drop = useFileDrop(wid, draftKey(channel.id, rootId), canReply);
  useEffect(() => {
    if (thread && !canReply) heading.current?.focus();
  }, [!!thread, canReply]);

  // THR-05 보고 있으면(창에 포커스) 마지막 답글까지 읽음
  const lastSeq = thread?.replies.at(-1)?.seq ?? 0;
  const lastRead = thread?.follow?.lastReadReplySeq ?? 0;
  useEffect(() => {
    if (!thread || lastSeq <= lastRead) return;
    const mark = () => {
      if (!document.hasFocus()) return;
      void api<ThreadReadStateDto>('POST', `/workspaces/${wid}/threads/${rootId}/read`, {
        seq: lastSeq,
      })
        .then((r) => {
          const s = useWorkspaces.getState();
          s.setThreadUnread(wid, r.unreadThreadCount);
          const f = s.byWs[wid]?.threads[rootId]?.follow;
          if (f) s.setFollow(wid, { ...f, lastReadReplySeq: r.lastReadReplySeq });
        })
        .catch(() => {});
    };
    const timer = setTimeout(mark, 300);
    window.addEventListener('focus', mark);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', mark);
    };
  }, [wid, rootId, lastSeq, lastRead, !!thread]);

  const following = !!thread?.follow?.following;
  const toggleFollow = async () => {
    try {
      const f = await api<ThreadFollowDto>(
        following ? 'DELETE' : 'PUT',
        `/workspaces/${wid}/threads/${rootId}/follow`,
      );
      useWorkspaces.getState().setFollow(wid, f);
    } catch (e) {
      setNotice(errorText(e));
    }
  };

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
        noteReadOnlyError(wid, channel.id, e);
        setNotice(errorText(e));
      }
    },
    [wid, channel.id],
  );
  const editDone = useCallback(() => {
    setEditing(null);
    composer.current?.commands.focus();
  }, []);
  const onEdit = useCallback((m: MessageDto) => setEditing(m.id), []);
  const copyLink = useCallback(
    (m: MessageDto) =>
      void navigator.clipboard?.writeText(appUrl(`/w/${wid}/c/${channel.id}?m=${m.id}`)),
    [wid, channel.id],
  );
  const editLast = useCallback(() => {
    const last = [...(useWorkspaces.getState().byWs[wid]?.threads[rootId]?.replies ?? [])]
      .reverse()
      .find((m) => m.userId === me && !m.deletedAt);
    if (last) setEditing(last.id);
  }, [wid, rootId, me]);
  const setComposer = useCallback((e: Editor | null) => {
    composer.current = e;
  }, []);

  const row = (m: MessageDto, grouped = false) => (
    <MessageRow
      key={m.id}
      message={m}
      grouped={grouped}
      users={ws.users}
      me={me}
      timeZone={ctx.timeZone}
      canDelete={m.userId === me || ws.me.role !== 'member'}
      canMarkUnread={false}
      editing={editing === m.id}
      highlighted={false}
      onEdit={onEdit}
      onEditDone={editDone}
      onSaveEdit={saveEdit}
      onDelete={setDeleting}
      onCopyLink={copyLink}
      onMarkUnread={() => {}}
      inThread
    />
  );
  const name = conversationName(channel, ws.users, me);

  return (
    <MessageContext.Provider value={ctx}>
      <aside
        ref={panel}
        aria-label={t('thread.title')}
        className={cn(
          'flex flex-col bg-canvas',
          narrow
            ? 'fixed top-0 left-0 z-30 h-app w-full'
            : 'relative w-[400px] shrink-0 border-l border-line',
        )}
        {...drop.handlers}
        // 패널 안 Esc는 닫기 (편집 취소·자동완성 닫기처럼 이미 처리한 Esc는 건드리지 않는다)
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
          // 편집 중인 메시지(Esc = 편집 취소)나 열린 자동완성(Esc = 목록 닫기)에서는 패널을 닫지 않는다.
          // 작성기는 Esc를 처리하지 않아도 기본 동작을 막으므로 defaultPrevented로는 판단할 수 없다
          const target = e.target as HTMLElement;
          if (target.closest(`[aria-label="${t('composer.editLabel')}"]`)) return;
          if (target.getAttribute('aria-autocomplete') === 'list') return;
          if (target.closest('[role="menu"], [role="dialog"]')) return;
          e.preventDefault();
          onClose();
        }}
      >
        <DropOverlay show={drop.dragging} />
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {announcement}
        </p>
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-subtle px-4">
          {narrow && (
            <IconButton
              label={t('thread.back')}
              icon={<ArrowLeft size={18} />}
              size={32}
              onClick={onClose}
            />
          )}
          <div className="min-w-0 flex-1">
            <h2
              ref={heading}
              tabIndex={-1}
              className="text-base font-bold text-fg focus:outline-none"
            >
              {t('thread.title')}
            </h2>
            <p className="truncate text-xs text-fg-muted">{t('thread.in', { name })}</p>
          </div>
          {thread && (
            <Button size="sm" variant="secondary" onClick={() => void toggleFollow()}>
              {/* 상태는 버튼 글자 하나로만 (aria-pressed와 글자를 함께 바꾸면 두 번 읽힌다) */}
              {following ? t('thread.unfollow') : t('thread.follow')}
            </Button>
          )}
          {!narrow && (
            <IconButton label={t('thread.close')} icon={<X size={16} />} onClick={onClose} />
          )}
        </header>
        {notice && (
          <p role="alert" className="bg-highlight px-4 py-2 text-sm text-fg">
            {notice}
          </p>
        )}
        <div
          ref={scroller}
          role="log"
          aria-label={t('thread.title')}
          aria-live="off"
          tabIndex={0}
          onKeyDown={(e) => scroller.current && handleRowNavigation(e, scroller.current)}
          className="min-h-0 flex-1 overflow-y-auto py-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
        >
          {error ? (
            <div role="alert" className="p-4 text-sm text-fg-muted">
              <p>
                {t('thread.loadFailed')} {error}
              </p>
              <Button
                className="mt-2"
                size="sm"
                variant="secondary"
                onClick={() => setAttempt((n) => n + 1)}
              >
                {t('common.retry')}
              </Button>
            </div>
          ) : !thread ? (
            <div className="p-6 text-center text-fg-muted">
              <Spinner label={t('common.loading')} />
            </div>
          ) : (
            <>
              {thread.root && row(thread.root)}
              <div
                className="my-2 flex items-center gap-2 px-5 text-xs text-fg-subtle"
                role="separator"
                aria-label={t('thread.replies', {
                  count: thread.root?.replyCount ?? thread.replies.length,
                })}
              >
                <span>
                  {t('thread.replies', { count: thread.root?.replyCount ?? thread.replies.length })}
                </span>
                <span className="h-px flex-1 bg-line" aria-hidden />
              </div>
              {thread.hasMoreBefore && (
                <div className="px-5 pb-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={loadingOlder}
                    onClick={() => void loadOlder()}
                  >
                    {t('channel.loadOlder')}
                  </Button>
                </div>
              )}
              {thread.replies.length === 0 && pending.length === 0 && (
                <p className="px-5 text-sm text-fg-muted">{t('thread.empty')}</p>
              )}
              {thread.replies.map((m, i) => {
                const prev = thread.replies[i - 1];
                const grouped =
                  !!prev &&
                  prev.userId === m.userId &&
                  new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000;
                return row(m, grouped);
              })}
              {pending.map((p) => (
                <PendingRow
                  key={p.clientMsgId}
                  p={p}
                  grouped={false}
                  users={ws.users}
                  timeZone={ctx.timeZone}
                  onRetry={() => retry(p)}
                  onDiscard={() => discard(p)}
                />
              ))}
            </>
          )}
        </div>
        {isMember && readOnly && !channel.archivedAt && (
          <p
            role="status"
            className="mx-4 mb-4 flex shrink-0 items-center gap-2 rounded-lg border border-line bg-subtle p-3 text-sm text-fg-muted"
          >
            <Lock size={14} aria-hidden className="shrink-0" />
            {readOnlyNotice(readOnly)}
          </p>
        )}
        {canReply && (
          <div className="shrink-0 px-4 pb-4">
            <Suspense fallback={<div className="h-[118px]" />}>
              <ComposerBox
                ariaLabel={t('thread.composer')}
                placeholder={t('thread.placeholder')}
                wid={wid}
                channel={channel}
                threadRootId={rootId}
                memberIds={memberIds}
                editorRef={setComposer}
                onSend={(doc, o) => send(doc, o)}
                onArrowUpEmpty={editLast}
              />
            </Suspense>
          </div>
        )}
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
              <Button
                variant="danger"
                onClick={async () => {
                  const m = deleting;
                  setDeleting(null);
                  if (m)
                    await api('DELETE', `/workspaces/${wid}/messages/${m.id}`).catch((e) =>
                      setNotice(errorText(e)),
                    );
                }}
              >
                {t('message.delete')}
              </Button>
            </>
          }
        >
          {null}
        </Dialog>
      </aside>
    </MessageContext.Provider>
  );
}
