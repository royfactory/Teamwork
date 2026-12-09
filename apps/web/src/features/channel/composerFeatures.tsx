import type { SuggestSource, SuggestView } from '@weave/editor';
import { LIMITS, TIMINGS, type Doc, type DraftDto } from '@weave/shared';
import { Autocomplete, Avatar } from '@weave/ui';
import { Hash, Lock } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import { t } from '../../i18n';
import { loadEmoji, searchEmoji, searchEmojiNames, useEmojiDataIfLoaded } from '../../lib/emoji';
import { displayName } from '../../lib/names';
import { suggestChannels, suggestUsers } from '../../lib/suggest';
import { realtime } from '../../realtime/socket';
import { typingKey, typingPhrase, typingUsers, usePresence } from '../../stores/presence';
import { activeUsers, draftKey, useWorkspaces } from '../../stores/workspace';

// ── MSG-03 / MSG-04 자동완성 ──────────────────────────────

export function useSuggestSource(
  wid: string,
  memberIds: ReadonlySet<string> | null,
  broadcast: boolean,
): SuggestSource {
  const ws = useWorkspaces((s) => s.byWs[wid])!;
  // 전체 이모지 데이터는 `:` 뒤 두 글자(LIMITS.emojiAutocompleteMinChars)를 쳤을 때 처음 불러온다
  const emoji = useEmojiDataIfLoaded();
  return useMemo(
    () => ({
      users: (q) =>
        suggestUsers(q, {
          users: activeUsers(ws),
          memberIds,
          me: ws.me.userId,
          broadcast,
          labels: {
            notMember: t('mention.notMember'),
            channel: t('mention.channel'),
            here: t('mention.here'),
          },
        }),
      channels: (q) => suggestChannels(q, Object.values(ws.channels)),
      emoji: (q) => {
        if (q.length < LIMITS.emojiAutocompleteMinChars) return [];
        if (!emoji) {
          // 전체 데이터를 받는 동안에도 바로 제안한다 (렌더링용 맵의 단축 이름)
          void loadEmoji();
          return searchEmojiNames(q).map((e) => ({
            id: e.name,
            label: `:${e.name}:`,
            icon: { kind: 'emoji', char: e.char },
            insert: { type: 'emoji', attrs: { name: e.name, char: e.char } },
          }));
        }
        return searchEmoji(emoji, q).map((e) => ({
          id: e.name,
          label: `:${e.name}:`,
          description: e.label,
          icon: { kind: 'emoji', char: e.char },
          insert: { type: 'emoji', attrs: { name: e.name, char: e.char } },
        }));
      },
    }),
    [ws.users, ws.channels, ws.me.userId, memberIds, broadcast, emoji],
  );
}

/** 06 §5.2 Autocomplete 목록 (작성기가 넘긴 상태를 그린다) */
export function renderSuggestions(view: SuggestView | null) {
  if (!view) return null;
  const label =
    view.kind === 'user'
      ? t('suggest.users')
      : view.kind === 'channel'
        ? t('suggest.channels')
        : t('suggest.emoji');
  return (
    <Autocomplete
      id={view.listId}
      label={label}
      countLabel={
        view.items.length
          ? t('suggest.count', { count: Math.min(8, view.items.length) })
          : undefined
      }
      items={view.items.map((it) => {
        const icon = it.icon as
          { kind: string; userId?: string; char?: string; src?: string | null } | undefined;
        return {
          id: it.id,
          label: it.label,
          description: it.description ?? null,
          hint: it.hint ?? null,
          icon:
            icon?.kind === 'user' ? (
              <Avatar userId={icon.userId!} name={it.label} src={icon.src ?? null} size={20} />
            ) : icon?.kind === 'channel' ? (
              <Hash size={14} aria-hidden />
            ) : icon?.kind === 'private' ? (
              <Lock size={14} aria-hidden />
            ) : icon?.kind === 'emoji' ? (
              <span aria-hidden>{icon.char}</span>
            ) : undefined,
        };
      })}
      activeIndex={view.activeIndex}
      onPick={view.pick}
      onHover={view.hover}
      anchor={view.anchor}
      emptyLabel={view.kind === 'emoji' && view.query.length < 2 ? undefined : t('suggest.empty')}
    />
  );
}

// ── MSG-10 임시 저장 ─────────────────────────────────────

/** 문서 내용이 같은가 (키 순서와 무관하게 비교) */
export function sameDoc(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(norm)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v as Record<string, unknown>)
              .filter(([, x]) => x !== undefined)
              .sort(([x], [y]) => x.localeCompare(y))
              .map(([k, x]) => [k, norm(x)]),
          )
        : v;
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/**
 * 대화방·스레드 입력창별 임시 저장. 바뀌면 스토어에 바로 넣고(사이드바 ✏️), 서버에는 1초 디바운스로 PUT,
 * 비면 DELETE. 메시지를 보내면 서버가 지우고 draft.updated를 낸다 → 로컬에서도 바로 지운다
 */
export function useDraft(wid: string, channelId: string, threadRootId: string | null) {
  const key = draftKey(channelId, threadRootId);
  const initial = useMemo(
    () => useWorkspaces.getState().byWs[wid]?.drafts[key]?.contentJson ?? null,
    // 입력창이 처음 열릴 때 한 번만
    [],
  );
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<(() => void) | null>(null);
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    pending.current?.();
    pending.current = null;
  }, []);
  // 대화방을 옮기면(언마운트) 남은 저장을 바로 보낸다
  useEffect(() => flush, [flush]);

  const onChange = useCallback(
    (doc: Doc | null) => {
      const s = useWorkspaces.getState();
      const cur = s.byWs[wid]?.drafts[key];
      if (!doc && !cur) return;
      // 내용이 그대로면 저장하지 않는다: 저장된 임시 저장을 되살려 입력창을 열기만 해도 작성기가 변경을 알린다.
      // 그때 PUT하면 다른 기기에서 이미 보낸(서버가 지운) 임시 저장을 되살리게 된다
      if (doc && cur && sameDoc(doc, cur.contentJson)) return;
      const draft: DraftDto | null = doc
        ? { channelId, threadRootId, contentJson: doc, updatedAt: new Date().toISOString() }
        : null;
      s.setDraft(wid, key, draft);
      clearTimeout(timer.current);
      const path = `/workspaces/${wid}/channels/${channelId}/draft`;
      pending.current = () =>
        void (
          doc
            ? api('PUT', path, { threadRootId, contentJson: doc })
            : api('DELETE', `${path}${threadRootId ? `?threadRootId=${threadRootId}` : ''}`)
        ).catch(() => {});
      timer.current = setTimeout(flush, TIMINGS.draftSaveDebounceMs);
    },
    [wid, key, channelId, threadRootId, flush],
  );
  /** 보냈을 때: 서버가 지우므로 요청 없이 로컬만 */
  const sent = useCallback(() => {
    clearTimeout(timer.current);
    pending.current = null;
    useWorkspaces.getState().setDraft(wid, key, null);
  }, [wid, key]);
  return { initial, onChange, sent };
}

// ── PRES-02 입력 중 ──────────────────────────────────────

/** 입력하는 동안 3초에 한 번 typing 프레임을 보낸다 */
export function useTypingSender(wid: string, channelId: string, threadRootId: string | null) {
  const last = useRef(0);
  return useCallback(() => {
    const now = Date.now();
    if (now - last.current < TIMINGS.typingSendIntervalMs) return;
    last.current = now;
    realtime.sendTyping(wid, channelId, threadRootId);
  }, [wid, channelId, threadRootId]);
}

/** "OOO님 외 2명이 입력 중…" (스레드 입력창은 따로) */
export function TypingIndicator({
  wid,
  channelId,
  threadRootId,
}: {
  wid: string;
  channelId: string;
  threadRootId: string | null;
}) {
  const key = typingKey(wid, channelId, threadRootId);
  const entry = usePresence((s) => s.typing[key]);
  const users = useWorkspaces((s) => s.byWs[wid]?.users);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!entry || Object.keys(entry).length === 0) return;
    const id = setInterval(() => {
      setNow(Date.now());
      usePresence.getState().prune();
    }, 1_000);
    return () => clearInterval(id);
  }, [entry]);
  const phrase = typingPhrase(typingUsers(entry, now).map((u) => displayName(users?.[u])));
  return (
    // 06 §8 입력 중 표시는 시각 정보로만 둔다 (자주 바뀌는 문구를 읽으면 방해가 된다)
    <p className="h-4 px-1 pt-0.5 text-xs text-fg-subtle">
      {phrase ? t(phrase.key, phrase.vars) : ''}
    </p>
  );
}
