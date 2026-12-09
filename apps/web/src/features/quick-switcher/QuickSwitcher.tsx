import type { ChannelDto, QuickSwitchResponse } from '@weave/shared';
import { avatarSrc } from '../../lib/avatar';
import { Avatar, cn, Dialog } from '@weave/ui';
import { Hash, Lock, Users } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { t } from '../../i18n';
import { conversationName, displayName } from '../../lib/names';
import {
  fromServer,
  rankSwitch,
  recentVisits,
  userSearch,
  type SwitchEntry,
} from '../../lib/quickSwitch';
import { activeUsers, useWorkspaces } from '../../stores/workspace';

/**
 * SRCH-03 빠른 전환기 (Ctrl/Cmd+K): 06 §5.2 QuickSwitcher(모달 md, 검색 입력, 결과, 키 힌트).
 * 사이드바 데이터로 바로 매칭하고(입력마다 동기 계산), 150ms 뒤 서버 결과로 보강한다
 */
export function QuickSwitcher({
  open,
  onOpenChange,
  wid,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  wid: string;
}) {
  const ws = useWorkspaces((s) => s.byWs[wid])!;
  const navigate = useNavigate();
  const me = ws.me.userId;
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [server, setServer] = useState<SwitchEntry[]>([]);
  const [failed, setFailed] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const recent = useMemo(() => recentVisits(me, wid), [me, wid, open]);

  const local = useMemo<SwitchEntry[]>(() => {
    const out: SwitchEntry[] = Object.values(ws.channels).map((c) => ({
      kind: 'channel',
      id: c.id,
      label: conversationName(c, ws.users, me),
      channel: { ...c, joined: true },
    }));
    for (const u of activeUsers(ws)) {
      if (u.id === me) continue;
      const dm = Object.values(ws.channels).find(
        (c) => c.type === 'dm' && (c.dmUserIds ?? []).includes(u.id),
      );
      out.push({
        kind: 'user',
        id: u.id,
        label: displayName(u),
        search: userSearch(u),
        user: u,
        dmChannelId: dm?.id ?? null,
      });
    }
    return out;
  }, [ws.channels, ws.users, me]);

  useEffect(() => {
    setServer([]);
    setFailed(false);
    const term = q.trim();
    if (!term) return;
    const timer = setTimeout(() => {
      api<QuickSwitchResponse>(
        'GET',
        `/workspaces/${wid}/quick-switch?q=${encodeURIComponent(term)}`,
      )
        .then((r) =>
          setServer(
            fromServer(
              // ADM-02 비활성화·나간 사람은 빠른 전환기에서 뺀다 (서버가 이미 빼도 이벤트 직후 경합 대비)
              r.items.filter(
                (i) =>
                  i.kind !== 'user' ||
                  !useWorkspaces.getState().byWs[wid]?.users[i.user.id]?.inactive,
              ),
              (i) =>
                i.kind === 'channel'
                  ? conversationName(i.channel, ws.users, me)
                  : displayName(i.user),
            ),
          ),
        )
        .catch(() => setFailed(true));
    }, 150);
    return () => clearTimeout(timer);
  }, [q, wid]);

  const ranked = useMemo(
    () => rankSwitch([...local, ...server], q, recent),
    [local, server, q, recent],
  );
  // 06 §5.2 결과 그룹: 검색어가 없으면 최근, 있으면 채널 / 사람 (키보드 이동은 그룹을 이어서)
  const groups = useMemo(
    () =>
      q.trim()
        ? [
            {
              id: 'channels',
              label: t('switcher.channels'),
              items: ranked.filter((e) => e.kind === 'channel'),
            },
            {
              id: 'people',
              label: t('switcher.people'),
              items: ranked.filter((e) => e.kind === 'user'),
            },
          ].filter((g) => g.items.length)
        : [{ id: 'recent', label: t('switcher.recent'), items: ranked }],
    [ranked, q],
  );
  const results = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const current = Math.min(active, Math.max(0, results.length - 1));

  const choose = async (e: SwitchEntry | undefined) => {
    if (!e) return;
    onOpenChange(false);
    setQ('');
    if (e.kind === 'channel') return navigate(`/w/${wid}/c/${e.id}`);
    if (e.dmChannelId) return navigate(`/w/${wid}/c/${e.dmChannelId}`);
    const c = await api<ChannelDto>('POST', `/workspaces/${wid}/conversations/dm`, {
      userIds: [e.id],
    });
    useWorkspaces
      .getState()
      .upsertChannel(wid, { ...c, lastReadSeq: c.lastSeq, lastUnreadSeq: c.lastSeq });
    navigate(`/w/${wid}/c/${c.id}`);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') setActive((i) => Math.min(results.length - 1, i + 1));
    else if (e.key === 'ArrowUp') setActive((i) => Math.max(0, i - 1));
    else if (e.key === 'Enter') void choose(results[current]);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-i="${current}"]`)
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('switcher.title')}
      closeLabel={t('common.close')}
      size="md"
    >
      <input
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls="switcher-list"
        aria-activedescendant={results.length ? `switcher-${current}` : undefined}
        aria-label={t('switcher.input')}
        placeholder={t('switcher.input')}
        autoFocus
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        className="h-11 w-full rounded-md border border-line-strong bg-canvas px-3 text-base text-fg placeholder:text-fg-subtle focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
      />
      <p className="sr-only" aria-live="polite">
        {q.trim() ? t('switcher.count', { count: results.length }) : ''}
      </p>
      {failed && (
        <p role="status" className="mt-2 text-xs text-fg-muted">
          {t('switcher.failed')}
        </p>
      )}
      <div id="switcher-list" className="mt-2 max-h-80 overflow-y-auto" ref={listRef}>
        {results.length === 0 && (
          <p className="px-2 py-3 text-sm text-fg-muted">{t('switcher.empty')}</p>
        )}
        {groups.map((g) => {
          const offset = results.indexOf(g.items[0]!);
          return (
            <div key={g.id} className="mt-1">
              <p
                className="px-2 pt-1 text-xs font-semibold text-fg-muted"
                id={`switcher-g-${g.id}`}
              >
                {g.label}
              </p>
              <ul role="listbox" aria-labelledby={`switcher-g-${g.id}`}>
                {g.items.map((e, k) => {
                  const i = offset + k;
                  return (
                    <li
                      key={`${e.kind}:${e.id}`}
                      id={`switcher-${i}`}
                      data-i={i}
                      role="option"
                      aria-selected={i === current}
                      onClick={() => void choose(e)}
                      onMouseEnter={() => setActive(i)}
                      className={cn(
                        'relative flex cursor-default items-center gap-2 rounded-md px-2 py-2 text-sm',
                        // 현재 항목: 배경 + 왼쪽 막대 (색만으로 구분하지 않는다)
                        i === current &&
                          'bg-mention before:absolute before:inset-y-1 before:left-0 before:w-[3px] before:rounded-full before:bg-mention-bar',
                      )}
                    >
                      <span
                        className="flex size-5 items-center justify-center text-fg-muted"
                        aria-hidden
                      >
                        {e.kind === 'user' ? (
                          <Avatar
                            userId={e.id}
                            name={e.label}
                            src={avatarSrc(ws.users[e.id], 20)}
                            size={20}
                          />
                        ) : e.channel.type === 'private' ? (
                          <Lock size={14} />
                        ) : e.channel.type === 'public' ? (
                          <Hash size={14} />
                        ) : (
                          <Users size={14} />
                        )}
                      </span>
                      <span
                        className={cn(
                          'truncate text-fg',
                          e.kind === 'channel' && e.channel.hasUnread && 'font-bold',
                        )}
                      >
                        {e.label}
                      </span>
                      {e.kind === 'channel' && !e.channel.joined && (
                        <span className="ml-auto shrink-0 text-xs whitespace-nowrap text-fg-subtle">
                          {t('switcher.notJoined')}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-xs text-fg-subtle">{t('switcher.hint')}</p>
    </Dialog>
  );
}
