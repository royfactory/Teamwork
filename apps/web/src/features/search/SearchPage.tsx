import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { HighlightedText } from '@weave/editor';
import {
  isEmptySearchQuery,
  type SearchChannelsResponse,
  type SearchFilesResponse,
  type SearchMessagesResponse,
  type SearchPeopleResponse,
  type SearchSort,
} from '@weave/shared';
import {
  Avatar,
  Banner,
  Button,
  SearchResultCard,
  Select,
  Spinner,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@weave/ui';
import { AlertTriangle, Hash, Lock, SearchX } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { avatarSrc } from '../../lib/avatar';
import { appPath } from '../../lib/basePath';
import { fullLabel, whenLabel } from '../../lib/format';
import { conversationName, displayName } from '../../lib/names';
import { filtersOf } from '../../lib/searchFilters';
import { useWorkspaces } from '../../stores/workspace';
import { ProfileTrigger } from '../presence/ProfileCard';
import { SearchFilters } from './SearchFilters';
import { FileRow } from '../files/FileRow';

type Tab = 'messages' | 'files' | 'channels' | 'people';
const TABS: Tab[] = ['messages', 'files', 'channels', 'people'];

function usePaged<T extends { nextCursor: string | null }>(
  key: unknown[],
  path: string,
  enabled: boolean,
) {
  return useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) =>
      api<T>('GET', `${path}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    staleTime: 15_000,
  });
}

/** SRCH-01·02·04 검색 결과 화면: 탭(메시지/파일/채널/사람), 정렬, 20개씩, 필터 ↔ 수식어 동기화 */
export default function SearchPage() {
  const { wid } = useParams();
  const [params, setParams] = useSearchParams();
  const q = params.get('q')?.trim() ?? '';
  const tab = (TABS as string[]).includes(params.get('tab') ?? '')
    ? (params.get('tab') as Tab)
    : 'messages';
  const sort: SearchSort = params.get('sort') === 'recent' ? 'recent' : 'relevance';
  const ws = useWorkspaces((s) => (wid ? s.byWs[wid] : undefined));
  const set = (patch: Record<string, string | null>) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) {
          if (v === null) n.delete(k);
          else n.set(k, v);
        }
        return n;
      },
      { replace: false },
    );
  // SRCH-02 칩은 서버가 해석한 결과(resolved)로 이름을 보여준다. 결과 목록과 같은 쿼리를 구독만 한다
  const msgs = usePaged<SearchMessagesResponse>(
    ['search', wid, 'messages', q, sort],
    `/workspaces/${wid}/search/messages?q=${encodeURIComponent(q)}&sort=${sort}`,
    false,
  );
  const resolved = msgs.data?.pages[0]?.resolved ?? null;
  if (!wid || !ws) return null;
  const enc = encodeURIComponent(q);
  const base = `/workspaces/${wid}/search`;

  return (
    <section aria-labelledby="search-title" className="flex min-h-0 flex-1 flex-col">
      {/* 탭 목록과 내용이 같은 Tabs 아래 있어야 aria-controls가 실제 패널을 가리킨다 (UX-06 axe) */}
      <Tabs
        value={tab}
        onValueChange={(v) => set({ tab: v === 'messages' ? null : v })}
        className="flex min-h-0 flex-1 flex-col"
      >
        <header className="shrink-0 border-b border-line px-5 pt-4 max-md:px-3">
          <h2 id="search-title" className="text-lg font-bold text-fg">
            {q ? t('search.titleFor', { q }) : t('search.title')}
          </h2>
          <TabsList label={t('search.tabs')} className="mt-2 shadow-none">
            {TABS.map((k) => (
              <TabsTrigger key={k} value={k}>
                {t(`search.tab.${k}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 max-md:px-3">
          {!q ? (
            <TabsContent value={tab} className="pt-0">
              <p className="text-sm text-fg-muted">{t('search.enterQuery')}</p>
            </TabsContent>
          ) : (
            <>
              <TabsContent value="messages" className="pt-0">
                <SearchFilters
                  wid={wid}
                  query={q}
                  resolved={resolved}
                  onChange={(next) => set({ q: next || null })}
                />
                <div className="my-3 flex items-center justify-end">
                  <Select
                    label={t('search.sort')}
                    hideLabel
                    value={sort}
                    onChange={(e) => set({ sort: e.target.value === 'recent' ? 'recent' : null })}
                    options={[
                      { value: 'relevance', label: t('search.sortRelevance') },
                      { value: 'recent', label: t('search.sortRecent') },
                    ]}
                  />
                </div>
                {tab === 'messages' && (
                  <MessageResults
                    wid={wid}
                    q={q}
                    sort={sort}
                    path={`${base}/messages?q=${enc}&sort=${sort}`}
                    onClearFilters={(next) => set({ q: next })}
                  />
                )}
              </TabsContent>
              <TabsContent value="files" className="pt-0">
                {tab === 'files' && <FileResults wid={wid} q={q} path={`${base}/files?q=${enc}`} />}
              </TabsContent>
              <TabsContent value="channels" className="pt-0">
                {tab === 'channels' && (
                  <ChannelResults wid={wid} q={q} path={`${base}/channels?q=${enc}`} />
                )}
              </TabsContent>
              <TabsContent value="people" className="pt-0">
                {tab === 'people' && (
                  <PeopleResults wid={wid} q={q} path={`${base}/people?q=${enc}`} />
                )}
              </TabsContent>
            </>
          )}
        </div>
      </Tabs>
    </section>
  );
}

/** "결과 20개" / 다음 페이지가 있으면 "결과 20개 이상" (서버가 전체 수를 주지 않는다) */
export function countText(n: number, more: boolean) {
  return more ? t('search.countMore', { count: n }) : t('search.count', { count: n });
}

/**
 * SRCH-01 탭마다 하나뿐인 결과 상태(보이는 글자 + status): 결과 수, 결과 없음, 수식어 경고를 한 번에 읽는다
 */
function ResultStatus({
  query,
  count,
  q,
  extra = [],
}: {
  query: { isSuccess: boolean; hasNextPage: boolean };
  count: number;
  q: string;
  extra?: string[];
}) {
  if (!query.isSuccess) return <p role="status" className="sr-only" />;
  // 결과 없음 문구와 경고 배너는 화면에 따로 보이므로 여기서는 스크린리더에만 함께 읽힌다
  return (
    <p role="status" className="mb-2 text-xs text-fg-muted">
      {count === 0 ? (
        <span className="sr-only">{t('search.empty', { q })}</span>
      ) : (
        countText(count, query.hasNextPage)
      )}
      {extra.length > 0 && <span className="sr-only"> {extra.join(' ')}</span>}
    </p>
  );
}

function PageState({
  query,
  empty,
  children,
}: {
  query: {
    isPending: boolean;
    isError: boolean;
    error: unknown;
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    fetchNextPage: () => unknown;
    refetch: () => unknown;
  };
  empty: ReactNode | null;
  children: ReactNode;
}) {
  if (query.isPending)
    return (
      <div className="flex justify-center py-10">
        <Spinner size={20} label={t('common.loading')} />
      </div>
    );
  if (query.isError)
    return (
      <div role="alert" className="py-6 text-sm text-fg-danger">
        {errorText(query.error)}{' '}
        <Button size="sm" variant="secondary" onClick={() => void query.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    );
  return (
    <>
      {empty ?? children}
      {!empty && query.hasNextPage && (
        <div className="mt-4 flex justify-center">
          <Button
            variant="secondary"
            loading={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {t('search.more')}
          </Button>
        </div>
      )}
    </>
  );
}

function Empty({ q, onClear }: { q: string; onClear?: (() => void) | undefined }) {
  return (
    <div className="flex flex-col items-center gap-2 py-12 text-center">
      <SearchX size={32} aria-hidden className="text-fg-subtle" />
      <p className="font-semibold text-fg">{t('search.empty', { q })}</p>
      <p className="text-sm text-fg-muted">{t('search.emptyHint')}</p>
      {onClear && (
        <Button size="sm" variant="secondary" onClick={onClear}>
          {t('search.clearFilters')}
        </Button>
      )}
    </div>
  );
}

function MessageResults({
  wid,
  q,
  sort,
  path,
  onClearFilters,
}: {
  wid: string;
  q: string;
  sort: SearchSort;
  path: string;
  onClearFilters: (q: string) => void;
}) {
  const navigate = useNavigate();
  const ws = useWorkspaces((s) => s.byWs[wid])!;
  const me = ws.me.userId;
  const tz = ws.users[me]?.timezone ?? 'Asia/Seoul';
  const query = usePaged<SearchMessagesResponse>(['search', wid, 'messages', q, sort], path, true);
  // SRCH-05 서버가 이 검색을 최근 검색어에 남긴 뒤다 → 최근 검색어를 다시 받는다
  const qc = useQueryClient();
  const firstAt = query.isSuccess ? query.dataUpdatedAt : 0;
  useEffect(() => {
    if (firstAt) void qc.invalidateQueries({ queryKey: ['search-recent', wid] });
  }, [firstAt, qc, wid]);
  const first = query.data?.pages[0];
  const hits = query.data?.pages.flatMap((p) => p.hits) ?? [];
  const parsed = filtersOf(q);
  const words = [...parsed.terms, ...parsed.phrases.map((p) => `"${p}"`)].join(' ');
  const hasFilters = !isEmptySearchQuery({ ...parsed, terms: [], phrases: [] });

  // SRCH-02 찾지 못한 사람·대화방, 잘못된 날짜 안내
  const notices: string[] = [];
  if (first) {
    for (const r of first.resolved.from)
      if (!r.ids.length) notices.push(t('search.unknownPerson', { name: r.token }));
    for (const r of first.resolved.inUsers)
      if (!r.ids.length) notices.push(t('search.unknownPerson', { name: r.token }));
    for (const r of first.resolved.inChannels)
      if (!r.ids.length) notices.push(t('search.unknownChannel', { name: r.token }));
    for (const i of first.issues) notices.push(t(`search.issue.${i.code}`, { token: i.token }));
    if (first.narrowedToRecent) notices.push(t('search.narrowed'));
  }

  return (
    <>
      {notices.length > 0 && (
        <Banner variant="warning" icon={<AlertTriangle size={14} />} className="mb-3">
          <ul>
            {notices.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Banner>
      )}
      <ResultStatus query={query} count={hits.length} q={q} extra={notices} />
      <PageState
        query={query}
        empty={
          query.isSuccess && hits.length === 0 ? (
            <Empty q={q} onClear={hasFilters && words ? () => onClearFilters(words) : undefined} />
          ) : null
        }
      >
        <ul className="flex flex-col gap-2">
          {hits.map((h) => {
            const author = h.message.userId ? ws.users[h.message.userId] : undefined;
            const name = conversationName(h.channel, ws.users, me);
            const target = h.message.threadRootId
              ? `/w/${wid}/c/${h.channel.id}?thread=${h.message.threadRootId}&m=${h.message.id}`
              : `/w/${wid}/c/${h.channel.id}?m=${h.message.id}`;
            return (
              <li key={h.message.id}>
                <SearchResultCard
                  channel={
                    // 공개 채널은 "#이름", 비공개는 자물쇠 + 이름(+ 낭독 "비공개 채널"), DM은 이름만
                    <span className="inline-flex items-center gap-1">
                      {h.channel.type === 'private' && (
                        <>
                          <Lock size={12} aria-hidden />
                          <span className="sr-only">{t('channel.private')} </span>
                        </>
                      )}
                      {h.channel.type === 'public' ? `#${name}` : name}
                    </span>
                  }
                  author={displayName(author)}
                  avatar={
                    <Avatar
                      userId={h.message.userId ?? 'system'}
                      name={displayName(author)}
                      src={avatarSrc(author, 36)}
                      size={36}
                    />
                  }
                  time={whenLabel(h.message.createdAt, tz)}
                  timeTitle={fullLabel(h.message.createdAt, tz)}
                  dateTime={h.message.createdAt}
                  body={
                    h.message.contentText ? (
                      <HighlightedText text={h.message.contentText} ranges={h.highlights} />
                    ) : null
                  }
                  threadLabel={h.isThreadReply ? t('search.threadReply') : null}
                  extra={
                    h.message.files?.length
                      ? t('search.attachments', { count: h.message.files.length })
                      : null
                  }
                  href={appPath(target)}
                  onNavigate={(e) => {
                    e.preventDefault();
                    void navigate(target);
                  }}
                />
              </li>
            );
          })}
        </ul>
      </PageState>
    </>
  );
}

function FileResults({ wid, q, path }: { wid: string; q: string; path: string }) {
  const query = usePaged<SearchFilesResponse>(['search', wid, 'files', q], path, true);
  const files = query.data?.pages.flatMap((p) => p.files) ?? [];
  return (
    <>
      <ResultStatus query={query} count={files.length} q={q} />
      <PageState query={query} empty={query.isSuccess && !files.length ? <Empty q={q} /> : null}>
        <ul className="flex flex-col gap-2">
          {files.map((f) => (
            <li key={f.id}>
              <FileRow wid={wid} file={f} />
            </li>
          ))}
        </ul>
      </PageState>
    </>
  );
}

function ChannelResults({ wid, q, path }: { wid: string; q: string; path: string }) {
  const navigate = useNavigate();
  const query = usePaged<SearchChannelsResponse>(['search', wid, 'channels', q], path, true);
  const list = query.data?.pages.flatMap((p) => p.channels) ?? [];
  return (
    <>
      <ResultStatus query={query} count={list.length} q={q} />
      <PageState query={query} empty={query.isSuccess && !list.length ? <Empty q={q} /> : null}>
        <ul className="flex flex-col gap-1">
          {list.map((c) => (
            <li key={c.id}>
              <a
                href={appPath(`/w/${wid}/c/${c.id}`)}
                onClick={(e) => {
                  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.preventDefault();
                  void navigate(`/w/${wid}/c/${c.id}`);
                }}
                className="flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
              >
                {c.type === 'private' ? (
                  <Lock size={16} aria-hidden />
                ) : (
                  <Hash size={16} aria-hidden />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-fg">{c.name}</span>
                  {(c.topic || c.purpose) && (
                    <span className="block truncate text-sm text-fg-muted">
                      {c.topic || c.purpose}
                    </span>
                  )}
                </span>
                <span className="text-xs text-fg-subtle">
                  {t('dialog.browse.members', { count: c.memberCount })}
                  {c.joined ? ` · ${t('dialog.browse.joined')}` : ''}
                </span>
              </a>
            </li>
          ))}
        </ul>
      </PageState>
    </>
  );
}

function PeopleResults({ wid, q, path }: { wid: string; q: string; path: string }) {
  const query = usePaged<SearchPeopleResponse>(['search', wid, 'people', q], path, true);
  const list = query.data?.pages.flatMap((p) => p.users) ?? [];
  const ws = useWorkspaces((s) => s.byWs[wid])!;
  return (
    <>
      <ResultStatus query={query} count={list.length} q={q} />
      <PageState query={query} empty={query.isSuccess && !list.length ? <Empty q={q} /> : null}>
        <ul className="flex flex-col gap-1">
          {list.map((u) => (
            <li key={u.id} className="flex items-center gap-3 rounded-lg px-3 py-2">
              <Avatar userId={u.id} name={u.name} src={avatarSrc(u, 36)} size={36} />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-fg">{displayName(u)}</span>
                <span className="block truncate text-sm text-fg-muted">
                  {[u.displayName ? u.name : null, u.title].filter(Boolean).join(' · ')}
                </span>
              </span>
              <ProfileTrigger
                user={u}
                wid={wid}
                myZone={ws.users[ws.me.userId]?.timezone ?? 'Asia/Seoul'}
                me={ws.me.userId}
                label={t('search.viewProfileOf', { name: displayName(u) })}
              >
                <span className="text-sm text-fg-link underline">{t('search.viewProfile')}</span>
              </ProfileTrigger>
            </li>
          ))}
        </ul>
      </PageState>
    </>
  );
}
