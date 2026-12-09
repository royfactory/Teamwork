import type { ListThreadsResponse, ThreadListItemDto } from '@weave/shared';
import { Button, Spinner } from '@weave/ui';
import { MessageContent } from '@weave/editor';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { emojiChar } from '../../lib/emoji';
import { whenLabel } from '../../lib/format';
import { conversationName, displayName } from '../../lib/names';
import { FileDropZone } from '../files/FileDropZone';
import { useSession } from '../../stores/session';
import { draftKey, useWorkspaces } from '../../stores/workspace';
import { contentLabels } from '../channel/MessageRow';
import { useSend } from '../channel/useSend';

const ComposerBox = lazy(() =>
  import('../channel/ComposerBox').then((m) => ({ default: m.ComposerBox })),
);

/**
 * THR-05 스레드 모아보기: 팔로우 중인 스레드(마지막 답글 최신순), 안 읽은 스레드 강조,
 * 루트와 최근 답글 3개. 누르면 그 대화방의 스레드 패널로 간다
 */
export function ThreadsView() {
  const { wid } = useParams() as { wid: string };
  const ws = useWorkspaces((s) => s.byWs[wid]);
  const tz = useSession((s) => s.me?.timezone) ?? 'Asia/Seoul';
  const navigate = useNavigate();
  const [items, setItems] = useState<ThreadListItemDto[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async (next?: string) => {
    setLoading(true);
    try {
      const r = await api<ListThreadsResponse>(
        'GET',
        `/workspaces/${wid}/threads${next ? `?cursor=${encodeURIComponent(next)}` : ''}`,
      );
      setItems((cur) => (next && cur ? [...cur, ...r.threads] : r.threads));
      // 각 스레드를 스토어 캐시에 올린다: 이 화면에서 보낸 답글·실시간 답글이 바로 붙는다 (이미 열어 본 캐시는 그대로)
      const st = useWorkspaces.getState();
      for (const it of r.threads)
        if (!st.byWs[wid]?.threads[it.root.id])
          st.setThread(
            wid,
            {
              root: it.root,
              replies: it.latestReplies,
              hasMoreBefore: it.root.replyCount > it.latestReplies.length,
              hasMoreAfter: false,
              follow: {
                rootId: it.root.id,
                following: true,
                lastReadReplySeq: it.lastReadReplySeq,
              },
            },
            'replace',
          );
      setCursor(r.nextCursor);
      useWorkspaces.getState().setThreadUnread(wid, r.unreadCount);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, [wid]);

  if (!ws) return null;
  const resolve = {
    meId: ws.me.userId,
    userName: (id: string) => (ws.users[id] ? displayName(ws.users[id]) : undefined),
    channel: (id: string) => (ws.channels[id] ? { name: ws.channels[id].name ?? '' } : null),
    emoji: emojiChar,
  };
  return (
    <section aria-label={t('threads.title')} className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center border-b border-line px-5">
        <h2 className="text-lg font-bold text-fg">{t('threads.title')}</h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {error ? (
          <div role="alert" className="text-fg-muted">
            <p>{error}</p>
            <Button className="mt-2" size="sm" variant="secondary" onClick={() => void load()}>
              {t('common.retry')}
            </Button>
          </div>
        ) : !items ? (
          <Spinner label={t('common.loading')} />
        ) : items.length === 0 ? (
          <p className="text-fg-muted">{t('threads.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {items.map((it) => {
              const c = ws.channels[it.channelId];
              const name = c ? conversationName(c, ws.users, ws.me.userId) : '';
              return (
                <li key={it.root.id}>
                  <article
                    aria-label={`${name} · ${displayName(ws.users[it.root.userId ?? ''])}`}
                    data-unread={it.hasUnread ? 'true' : 'false'}
                    className={`rounded-lg border p-3 ${it.hasUnread ? 'border-line-selected bg-mention' : 'border-line'}`}
                  >
                    <p className="text-xs text-fg-muted">
                      {c && (c.type === 'public' || c.type === 'private') ? `#${name}` : name}
                      {it.hasUnread && (
                        <span className="ml-2 font-bold text-fg-link">{t('threads.unread')}</span>
                      )}
                    </p>
                    <div className={`mt-1 text-sm text-fg ${it.hasUnread ? 'font-semibold' : ''}`}>
                      <span className="font-bold">
                        {displayName(ws.users[it.root.userId ?? ''])}
                      </span>{' '}
                      <span className="text-xs font-normal text-fg-subtle">
                        {whenLabel(it.root.createdAt, tz)}
                      </span>
                      <MessageContent
                        doc={it.root.contentJson}
                        fallbackText={it.root.contentText}
                        labels={contentLabels()}
                        resolve={resolve}
                      />
                    </div>
                    <ThreadReplies wid={wid} item={it} resolve={resolve} tz={tz} />
                    <Button
                      className="mt-2"
                      size="sm"
                      variant="secondary"
                      onClick={() => navigate(`/w/${wid}/c/${it.channelId}?thread=${it.root.id}`)}
                    >
                      {t('threads.open')}
                    </Button>
                  </article>
                </li>
              );
            })}
          </ul>
        )}
        {cursor && (
          <Button
            className="mt-3"
            variant="ghost"
            loading={loading}
            onClick={() => void load(cursor)}
          >
            {t('threads.loadMore')}
          </Button>
        )}
      </div>
    </section>
  );
}

/** 최근 답글 3개 + 보내는 중인 답글 + THR-05 이 화면에서 바로 쓰는 답글 입력창 */
function ThreadReplies({
  wid,
  item,
  resolve,
  tz,
}: {
  wid: string;
  item: ThreadListItemDto;
  resolve: Parameters<typeof MessageContent>[0]['resolve'];
  tz: string;
}) {
  const ws = useWorkspaces((s) => s.byWs[wid])!;
  const rootId = item.root.id;
  const cached = ws.threads[rootId]?.replies;
  const replies = (cached ?? item.latestReplies).slice(-3);
  const pending = (ws.pending[item.channelId] ?? []).filter((p) => p.threadRootId === rootId);
  const channel = ws.channels[item.channelId];
  const { send } = useSend(wid, item.channelId, ws.me.userId, rootId);
  return (
    <>
      <ul className="mt-2 border-l-2 border-line pl-3">
        {replies.map((r) => (
          <li key={r.id} className="text-sm text-fg">
            <span className="font-semibold">{displayName(ws.users[r.userId ?? ''])}</span>{' '}
            <span className="text-xs text-fg-subtle">{whenLabel(r.createdAt, tz)}</span>
            <MessageContent
              doc={r.contentJson}
              fallbackText={r.contentText}
              labels={contentLabels()}
              resolve={resolve}
            />
          </li>
        ))}
        {pending.map((p) => (
          <li key={p.clientMsgId} className="text-sm text-fg opacity-60" aria-busy="true">
            <span className="font-semibold">{displayName(ws.users[p.userId])}</span>{' '}
            <span className="text-xs text-fg-subtle">{t('message.pendingCaption')}</span>
            <MessageContent
              doc={p.contentJson}
              fallbackText={p.contentText}
              labels={contentLabels()}
              resolve={resolve}
            />
          </li>
        ))}
      </ul>
      {channel && !channel.archivedAt && !item.root.deletedAt && (
        <div className="mt-2">
          <FileDropZone wid={wid} uploadKey={draftKey(channel.id, rootId)}>
            <Suspense fallback={<div className="h-[118px]" />}>
              <ComposerBox
                ariaLabel={t('thread.composer')}
                placeholder={t('thread.placeholder')}
                wid={wid}
                channel={channel}
                threadRootId={rootId}
                memberIds={null}
                autoFocus={false}
                onSend={(doc, o) => send(doc, o)}
              />
            </Suspense>
          </FileDropZone>
        </div>
      )}
    </>
  );
}
