import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LIMITS, type RecentSearchesResponse } from '@weave/shared';
import { Autocomplete, Avatar, cn } from '@weave/ui';
import { Clock, Hash, Lock, Search, X } from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../api/client';
import { t } from '../../i18n';
import { avatarSrc } from '../../lib/avatar';
import { displayName } from '../../lib/names';
import { completeModifier, modifierAt, type ModifierContext } from '../../lib/searchFilters';
import { useWorkspaces } from '../../stores/workspace';

/** 최근 검색어 맨 앞에 넣는다 (같은 검색어는 앞으로 옮기고, 10개까지) */
export function pushRecent(
  list: RecentSearchesResponse['queries'],
  query: string,
  now = new Date(),
): RecentSearchesResponse['queries'] {
  return [{ query, searchedAt: now.toISOString() }, ...list.filter((x) => x.query !== query)].slice(
    0,
    LIMITS.recentSearchesMax,
  );
}

export interface SearchBarHandle {
  focus: () => void;
}

const LIST_ID = 'weave-search-suggest';
const RECENT_ID = 'weave-search-recent';

/**
 * SRCH-01 상단 검색창. Enter → 결과 화면. SRCH-02 `from:@` `in:#` `in:@` 자동완성(사람·채널),
 * SRCH-05 비어 있을 때 누르면 최근 검색어 10개(하나씩 지우기)
 */
export const SearchBar = forwardRef<SearchBarHandle, { wid: string; shortcut: string }>(
  function SearchBar({ wid, shortcut }, ref) {
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const input = useRef<HTMLInputElement>(null);
    const urlQ = params.get('q') ?? '';
    const [value, setValue] = useState(urlQ);
    // SRCH-02 결과 화면의 필터가 검색어를 바꾸면 검색창도 따라간다 (양방향 동기화)
    useEffect(() => setValue(urlQ), [urlQ]);
    const [open, setOpen] = useState(false);
    const [cursor, setCursor] = useState(0);
    const [active, setActive] = useState(0);
    const [recentActive, setRecentActive] = useState(-1);
    const qc = useQueryClient();
    useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }));
    const ws = useWorkspaces((s) => s.byWs[wid]);

    const recent = useQuery({
      queryKey: ['search-recent', wid],
      queryFn: () => api<RecentSearchesResponse>('GET', `/workspaces/${wid}/search/recent`),
      enabled: open,
      staleTime: 10_000,
    });

    const ctx: ModifierContext | null = open ? modifierAt(value, cursor) : null;
    const items = useMemo(() => {
      if (!ctx || !ws) return [];
      const p = ctx.prefix.toLowerCase();
      if (ctx.kind === 'inChannel')
        return Object.values(ws.channels)
          .filter(
            (c) =>
              (c.type === 'public' || c.type === 'private') && c.name?.toLowerCase().includes(p),
          )
          .slice(0, 8)
          .map((c) => ({
            id: c.id,
            label: c.name ?? '',
            value: c.name ?? '',
            icon:
              c.type === 'private' ? (
                <Lock size={14} aria-hidden />
              ) : (
                <Hash size={14} aria-hidden />
              ),
          }));
      return Object.values(ws.users)
        .filter((u) => [u.name, u.displayName ?? ''].some((n) => n.toLowerCase().includes(p)))
        .slice(0, 8)
        .map((u) => ({
          id: u.id,
          label: displayName(u),
          description: u.displayName ? u.name : u.title,
          value: u.name,
          icon: <Avatar userId={u.id} name={u.name} src={avatarSrc(u, 20)} size={20} />,
        }));
    }, [ctx?.kind, ctx?.prefix, ws]);

    const submit = (q: string) => {
      const query = q.trim().slice(0, LIMITS.searchQueryMaxLength);
      if (!query) return;
      setOpen(false);
      input.current?.blur();
      void navigate(`/w/${wid}/search?q=${encodeURIComponent(query)}`);
      // SRCH-05 서버는 검색할 때 남긴다. 화면에는 바로 맨 앞에 넣고(10개 유지), 검색 응답이 오면 다시 받는다.
      // 아직 받은 목록이 없어도 새 목록으로 시작한다. 진행 중인 요청(이 검색 전의 목록)은 먼저 취소한다:
      // 그 응답이 나중에 도착하면 방금 넣은 검색어를 덮어쓰고 "새로 받음"으로 남는다
      const key = ['search-recent', wid];
      void qc.cancelQueries({ queryKey: key }).then(() =>
        qc.setQueryData<RecentSearchesResponse>(key, (d) => ({
          queries: pushRecent(d?.queries ?? [], query),
        })),
      );
    };
    const pick = (i: number) => {
      const it = items[i];
      if (!it || !ctx) return;
      const next = completeModifier(value, ctx, it.value);
      setValue(next);
      setCursor(next.length);
      setActive(0);
      requestAnimationFrame(() => input.current?.setSelectionRange(next.length, next.length));
    };
    const recentList = open && !value.trim() ? (recent.data?.queries ?? []) : [];
    const showRecent = recentList.length > 0;
    const showSuggest = !!ctx;
    const expanded = showRecent || (showSuggest && items.length > 0);
    const popupId = showSuggest ? LIST_ID : RECENT_ID;
    const count = showSuggest ? items.length : recentList.length;
    // 최근 검색어는 ↓로 들어가기 전에는 아무것도 고르지 않는다 (-1)
    const current = showSuggest ? active : recentActive;
    const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
      // 한글 조합 중 Enter·방향키는 IME가 쓴다
      if (e.nativeEvent.isComposing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!count) return;
        e.preventDefault();
        const d = e.key === 'ArrowDown' ? 1 : -1;
        if (showSuggest) setActive((a) => (a + d + count) % count);
        else setRecentActive((a) => (a < 0 ? (d > 0 ? 0 : count - 1) : (a + d + count) % count));
        return;
      }
      if (showSuggest && items.length > 0 && (e.key === 'Enter' || e.key === 'Tab')) {
        e.preventDefault();
        return pick(active);
      }
      if (showRecent && recentActive >= 0) {
        const r = recentList[recentActive]!;
        if (e.key === 'Enter') {
          e.preventDefault();
          setValue(r.query);
          return submit(r.query);
        }
        if (e.key === 'Delete') {
          e.preventDefault();
          setRecentActive((a) => Math.min(a, recentList.length - 2));
          return void removeRecent(r.query);
        }
      }
      if (e.key === 'Enter') return (e.preventDefault(), submit(value));
      if (e.key === 'Escape') {
        e.preventDefault();
        if (expanded) setOpen(false);
        else input.current?.blur();
      }
    };
    const removeRecent = async (q: string) => {
      await api('DELETE', `/workspaces/${wid}/search/recent?q=${encodeURIComponent(q)}`).catch(
        () => {},
      );
      qc.setQueryData<RecentSearchesResponse>(['search-recent', wid], (d) =>
        d ? { queries: d.queries.filter((x) => x.query !== q) } : d,
      );
    };
    const rect = input.current?.getBoundingClientRect();

    return (
      <div
        className="relative min-w-0 max-w-[560px] flex-1"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
        }}
      >
        {/* 06 §5.2 SearchBar: 높이 28, 테두리 text.sidebar-muted(레일 위 3:1 이상), kbd caption */}
        <label className="flex h-7 items-center gap-2 rounded-md border border-fg-sidebar-muted bg-sidebar-hover px-2 text-fg-sidebar focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-fg-on-brand">
          <Search size={14} aria-hidden />
          <span className="sr-only">{t('search.label')}</span>
          <input
            ref={input}
            type="search"
            value={value}
            maxLength={LIMITS.searchQueryMaxLength}
            placeholder={t('search.placeholder', { name: ws?.workspace.name ?? '' })}
            aria-keyshortcuts={shortcut}
            role="combobox"
            aria-expanded={expanded}
            aria-haspopup="listbox"
            aria-autocomplete="list"
            aria-controls={expanded ? popupId : undefined}
            aria-activedescendant={expanded && current >= 0 ? `${popupId}-${current}` : undefined}
            onFocus={() => (setOpen(true), setRecentActive(-1))}
            onClick={() => setOpen(true)}
            onChange={(e) => {
              setValue(e.target.value);
              setCursor(e.target.selectionStart ?? e.target.value.length);
              setActive(0);
              setOpen(true);
            }}
            onSelect={(e) => setCursor(e.currentTarget.selectionStart ?? 0)}
            onKeyDown={onKey}
            className="h-full min-w-0 flex-1 bg-transparent text-sm text-fg-on-brand placeholder:text-fg-sidebar-muted focus:outline-none focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          <kbd
            aria-hidden
            className="rounded-sm border border-fg-sidebar-muted px-1 font-sans text-xs text-fg-sidebar-muted"
          >
            {shortcut.replace('Control', 'Ctrl').replace('Meta', '⌘')}
          </kbd>
        </label>
        {ctx && rect && (
          <Autocomplete
            id={LIST_ID}
            label={ctx.kind === 'inChannel' ? t('suggest.channels') : t('suggest.users')}
            items={items}
            activeIndex={active}
            onPick={pick}
            onHover={setActive}
            anchor={{ left: rect.left, top: rect.top, bottom: rect.bottom }}
            emptyLabel={t('suggest.empty')}
            countLabel={t('suggest.count', { count: items.length })}
          />
        )}
        {showRecent && (
          <div className="absolute top-full left-0 z-50 mt-1 w-full rounded-lg border border-line bg-canvas p-1 text-fg shadow-md">
            <p id={`${RECENT_ID}-label`} className="px-2 py-1 text-xs font-semibold text-fg-muted">
              {t('search.recent')}
              <span className="sr-only"> {t('search.recentHint')}</span>
            </p>
            <ul role="listbox" id={RECENT_ID} aria-labelledby={`${RECENT_ID}-label`}>
              {recentList.map((r, i) => (
                <li
                  key={r.query}
                  id={`${RECENT_ID}-${i}`}
                  role="option"
                  aria-selected={i === recentActive}
                  // 입력창에서 포커스를 빼앗지 않는다
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setRecentActive(i)}
                  onClick={() => (setValue(r.query), submit(r.query))}
                  className={cn(
                    'relative flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm',
                    i === recentActive &&
                      'bg-mention before:absolute before:inset-y-1 before:left-0 before:w-[3px] before:rounded-full before:bg-mention-bar',
                  )}
                >
                  <Clock size={14} aria-hidden className="shrink-0 text-fg-subtle" />
                  <span className="min-w-0 flex-1 truncate">{r.query}</span>
                  {/* 마우스용. 키보드는 Delete (목록 이름에 안내) */}
                  <span
                    aria-hidden
                    title={t('search.recentRemove', { q: r.query })}
                    onClick={(e) => {
                      e.stopPropagation();
                      void removeRecent(r.query);
                    }}
                    className="inline-flex size-6 items-center justify-center rounded-md text-fg-muted hover:bg-muted hover:text-fg"
                  >
                    <X size={14} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  },
);
