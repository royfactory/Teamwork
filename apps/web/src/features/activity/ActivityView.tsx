import type {
  ActivityDto,
  ActivityFilter,
  ActivityReadStateDto,
  ListActivityResponse,
} from '@weave/shared';
import { ActivityItem, Button, Spinner, Tabs, TabsContent, TabsList, TabsTrigger } from '@weave/ui';
import { AtSign, MessageSquareReply, Smile } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { emojiChar } from '../../lib/emoji';
import { dayLabel, timeLabel } from '../../lib/format';
import { conversationName, displayName } from '../../lib/names';
import { useSession } from '../../stores/session';
import { useWorkspaces } from '../../stores/workspace';
import { activityTitle, visibleActivity } from './activity';

const FILTERS: ActivityFilter[] = ['all', 'mentions', 'reactions', 'threads'];

/** NOTI-02 Activity: 필터(전체/멘션/리액션/스레드), 원문으로 이동, 안 읽음 수. 새 항목은 이벤트로 들어온다 */
export function ActivityView() {
  const { wid } = useParams() as { wid: string };
  const ws = useWorkspaces((s) => s.byWs[wid]);
  const tz = useSession((s) => s.me?.timezone) ?? 'Asia/Seoul';
  const navigate = useNavigate();
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [cursors, setCursors] = useState<Partial<Record<ActivityFilter, string | null>>>({});
  const [loaded, setLoaded] = useState<Partial<Record<ActivityFilter, boolean>>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (f: ActivityFilter, cursor?: string) => {
    setBusy(true);
    try {
      const q = `filter=${f}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const r = await api<ListActivityResponse>('GET', `/workspaces/${wid}/activity?${q}`);
      useWorkspaces.getState().mergeActivity(wid, r.items, r.unreadCount);
      setCursors((c) => ({ ...c, [f]: r.nextCursor }));
      setLoaded((l) => ({ ...l, [f]: true }));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!loaded[filter]) void load(filter);
  }, [filter]);

  const items = useMemo(
    () => (ws ? visibleActivity(ws.activity, filter) : []),
    [ws?.activity, filter],
  );
  if (!ws) return null;
  const name = (id: string | null) => displayName(id ? ws.users[id] : undefined);

  const markRead = async (body: { ids: string[] } | { all: true }) => {
    try {
      const r = await api<ActivityReadStateDto>('POST', `/workspaces/${wid}/activity/read`, body);
      useWorkspaces.getState().markActivityRead(wid, r.ids, r.unreadCount);
    } catch (e) {
      setError(errorText(e));
    }
  };
  const open = (a: ActivityDto) => {
    if (!a.readAt) void markRead({ ids: [a.id] });
    navigate(
      a.threadRootId
        ? `/w/${wid}/c/${a.channelId}?thread=${a.threadRootId}&m=${a.threadRootId}`
        : `/w/${wid}/c/${a.channelId}?m=${a.messageId}`,
    );
  };

  return (
    <section aria-label={t('activity.title')} className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-5">
        <h2 className="flex-1 text-lg font-bold text-fg">{t('activity.title')}</h2>
        {ws.activityUnread > 0 && (
          <Button size="sm" variant="secondary" onClick={() => void markRead({ all: true })}>
            {t('activity.markAll')}
          </Button>
        )}
      </header>
      <Tabs
        value={filter}
        onValueChange={(v) => setFilter(v as ActivityFilter)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="px-5 pt-3">
          <TabsList label={t('activity.filters')}>
            {FILTERS.map((f) => (
              <TabsTrigger key={f} value={f}>
                {t(`activity.filter.${f}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {/* 고른 필터의 결과 = 그 탭의 패널 */}
        <TabsContent value={filter} className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {error && (
            <div role="alert" className="px-2 pb-2 text-sm text-fg-muted">
              {t('activity.loadFailed')} {error}{' '}
              <Button size="sm" variant="ghost" onClick={() => void load(filter)}>
                {t('common.retry')}
              </Button>
            </div>
          )}
          {!loaded[filter] && !error ? (
            <div className="p-6 text-center">
              <Spinner label={t('common.loading')} />
            </div>
          ) : items.length === 0 ? (
            <p className="px-2 text-fg-muted">{t('activity.empty')}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {items.map((a) => {
                const c = ws.channels[a.channelId];
                return (
                  <li key={a.id}>
                    <ActivityItem
                      icon={
                        a.kind === 'reaction' ? (
                          a.emoji ? (
                            (emojiChar(a.emoji) ?? <Smile size={16} />)
                          ) : (
                            <Smile size={16} />
                          )
                        ) : a.kind === 'thread_reply' ? (
                          <MessageSquareReply size={16} />
                        ) : (
                          <AtSign size={16} />
                        )
                      }
                      title={activityTitle(a, name)}
                      preview={a.message.deletedAt ? t('message.deleted') : a.message.contentText}
                      meta={`${c ? `${c.type === 'public' || c.type === 'private' ? '#' : ''}${conversationName(c, ws.users, ws.me.userId)} · ` : ''}${dayLabel(a.createdAt, tz)} ${timeLabel(a.createdAt, tz)}`}
                      unread={!a.readAt}
                      unreadLabel={t('activity.unread')}
                      onOpen={() => open(a)}
                    />
                  </li>
                );
              })}
            </ul>
          )}
          {cursors[filter] && (
            <Button
              className="m-2"
              variant="ghost"
              loading={busy}
              onClick={() => void load(filter, cursors[filter]!)}
            >
              {t('activity.loadMore')}
            </Button>
          )}
        </TabsContent>
      </Tabs>
    </section>
  );
}
