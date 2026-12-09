import type { ContentResolver } from '@weave/editor';
import type { MessageDto, ReactionResultDto } from '@weave/shared';
import { useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../api/client';
import { noteReadOnlyError } from '../../lib/readOnly';
import { errorText } from '../../i18n';
import { appPath } from '../../lib/basePath';
import { channelFor, useChannelAccess } from '../../lib/channelAccess';
import { emojiChar } from '../../lib/emoji';
import { displayName } from '../../lib/names';
import { reactedByMe } from '../../stores/messages';
import { useSession } from '../../stores/session';
import { useWorkspaces, type WorkspaceState } from '../../stores/workspace';
import type { MessageCtx } from './MessageContext';

/** 스토어에서 지금 값을 찾는다 (행이 가진 값은 오래됐을 수 있다) */
export function findMessage(
  w: WorkspaceState | undefined,
  m: Pick<MessageDto, 'id' | 'channelId' | 'threadRootId'>,
) {
  if (!w) return undefined;
  const inList = w.messages[m.channelId]?.items.find((x) => x.id === m.id);
  if (inList) return inList;
  for (const t of Object.values(w.threads)) {
    if (t.root?.id === m.id) return t.root;
    const r = t.replies.find((x) => x.id === m.id);
    if (r) return r;
  }
  return undefined;
}

/**
 * MSG-07 리액션 토글: 바로 반영하고(낙관적), 응답(권위 있는 count)으로 확정한다. 실패하면 되돌린다
 */
export async function toggleReaction(
  wid: string,
  me: string,
  m: Pick<MessageDto, 'id' | 'channelId' | 'threadRootId' | 'reactions'>,
  emoji: string,
): Promise<void> {
  const s = useWorkspaces.getState();
  const fresh = findMessage(s.byWs[wid], m) ?? m;
  const cur = (fresh.reactions ?? []).find((r) => r.emoji === emoji);
  const mine = cur ? reactedByMe(cur, me) : false;
  const before = cur?.count ?? 0;
  s.reactLocal(wid, m, emoji, !mine, Math.max(0, before + (mine ? -1 : 1)));
  try {
    const r = await api<ReactionResultDto>(
      mine ? 'DELETE' : 'PUT',
      `/workspaces/${wid}/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`,
    );
    useWorkspaces.getState().reactLocal(wid, m, emoji, r.reactedByMe, r.count);
  } catch (e) {
    useWorkspaces.getState().reactLocal(wid, m, emoji, mine, before);
    throw e;
  }
}

/** 대화방·스레드 화면이 메시지 행에 넣는 공통 값 */
export function useMessageCtxValue(
  wid: string,
  opts: {
    isMember: boolean;
    onError: (text: string) => void;
    channelIdForThread?: string;
    /** CH-06 읽기 전용 DM */
    readOnly?: boolean;
  },
): MessageCtx {
  const ws = useWorkspaces((s) => s.byWs[wid])!;
  const tz = useSession((s) => s.me?.timezone) ?? 'Asia/Seoul';
  const navigate = useNavigate();
  const [, setParams] = useSearchParams();
  const access = useChannelAccess((s) => s.byId);
  const me = ws.me.userId;
  const { onError, isMember, channelIdForThread, readOnly = false } = opts;

  const openThread = useCallback(
    (rootId: string) => {
      if (channelIdForThread) navigate(`/w/${wid}/c/${channelIdForThread}?thread=${rootId}`);
      else
        setParams((p) => {
          p.set('thread', rootId);
          return p;
        });
    },
    [wid, navigate, setParams, channelIdForThread],
  );
  const react = useCallback(
    (m: MessageDto, emoji: string) =>
      void toggleReaction(wid, me, m, emoji).catch((e) => {
        noteReadOnlyError(wid, m.channelId, e);
        onError(errorText(e));
      }),
    [wid, me, onError],
  );
  const resolver = useMemo<ContentResolver>(
    () => ({
      meId: me,
      userName: (id) => (ws.users[id] ? displayName(ws.users[id]) : undefined),
      channel: (id) => {
        const c = ws.channels[id];
        if (c) return { name: c.name ?? '' };
        const known = channelFor(wid, id);
        return known ? { name: known.name ?? '' } : null;
      },
      emoji: emojiChar,
      onChannel: (id) => navigate(`/w/${wid}/c/${id}`),
      channelHref: (id) => appPath(`/w/${wid}/c/${id}`),
    }),
    // access: 채널 확인 결과가 오면 다시 그린다
    [wid, me, ws.users, ws.channels, navigate, access],
  );
  return useMemo(
    () => ({
      wid,
      me,
      timeZone: tz,
      users: ws.users,
      channels: ws.channels,
      isMember,
      readOnly,
      openThread,
      react,
      resolver,
    }),
    [wid, me, tz, ws.users, ws.channels, isMember, readOnly, openThread, react, resolver],
  );
}
