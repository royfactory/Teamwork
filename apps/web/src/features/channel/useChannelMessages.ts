import type { ListMessagesResponse } from '@weave/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiError } from '../../api/client';
import { api } from '../../api/client';
import { useWorkspaces } from '../../stores/workspace';

/** 불러온 구간이 seq를 포함하는지 (끝까지 불러왔으면 그 너머도 포함으로 본다) */
export function covers(
  list: { items: { seq: number }[]; hasMoreBefore: boolean; hasMoreAfter: boolean },
  seq: number,
): boolean {
  const first = list.items[0]?.seq;
  const last = list.items.at(-1)?.seq;
  if (first === undefined || last === undefined) return !list.hasMoreBefore && !list.hasMoreAfter;
  return (first <= seq || !list.hasMoreBefore) && (last >= seq || !list.hasMoreAfter);
}

/**
 * MSG-09 히스토리: 처음엔 안 읽은 곳 근처(around) 또는 최신, 위로 스크롤하면 before, 아래로는 after.
 * 메시지 링크(?m=)로 들어오면 jumpTo(seq)로 그 메시지 앞뒤를 불러온다(autoLoad=false로 첫 페이지를 미룬다)
 */
export function useChannelMessages(
  wid: string,
  cid: string,
  startSeq: number | null,
  autoLoad = true,
) {
  const list = useWorkspaces((s) => s.byWs[wid]?.messages[cid]);
  const setMessages = useWorkspaces((s) => s.setMessages);
  const [error, setError] = useState<ApiError | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const busy = useRef(false);
  const path = `/workspaces/${wid}/channels/${cid}/messages`;

  const [attempt, setAttempt] = useState(0);

  // 다시 들어왔는데 캐시된 목록이 첫 안 읽은 메시지를 포함하지 않으면(중간 페이지를 보다 나가서 그 뒤 메시지가
  // 붙지 않은 경우 등) 그 근처를 다시 불러온다 (MSG-09). 새 페이지가 올 때까지는 목록을 아직 없는 것으로 돌려준다:
  // 낡은 페이지로 처음 위치를 잡아 버리지 않게
  const [stale, setStale] = useState(
    () => !!list && autoLoad && startSeq !== null && !covers(list, startSeq),
  );
  useEffect(() => {
    if (!stale || startSeq === null) return;
    let cancelled = false;
    api<ListMessagesResponse>('GET', `${path}?around=${startSeq}`)
      .then((page) => {
        if (cancelled) return;
        setMessages(wid, cid, page, 'replace');
        setStale(false);
      })
      .catch((e: ApiError) => {
        if (cancelled) return;
        setError(e);
        setStale(false);
      });
    return () => {
      cancelled = true;
    };
  }, [stale]);
  useEffect(() => {
    if (list || !autoLoad) return;
    let cancelled = false;
    setError(null);
    const qs = startSeq !== null ? `?around=${startSeq}` : '';
    api<ListMessagesResponse>('GET', `${path}${qs}`)
      .then((page) => !cancelled && setMessages(wid, cid, page, 'replace'))
      .catch((e: ApiError) => !cancelled && setError(e));
    return () => {
      cancelled = true;
    };
    // 대화방이 바뀔 때만 처음 페이지를 불러온다
  }, [wid, cid, !!list, autoLoad, attempt]);

  const loadOlder = useCallback(async () => {
    const cur = useWorkspaces.getState().byWs[wid]?.messages[cid];
    if (!cur?.hasMoreBefore || busy.current || !cur.items[0]) return;
    busy.current = true;
    setLoadingOlder(true);
    try {
      const page = await api<ListMessagesResponse>('GET', `${path}?before=${cur.items[0].seq}`);
      setMessages(wid, cid, page, 'older');
    } finally {
      busy.current = false;
      setLoadingOlder(false);
    }
  }, [wid, cid, path, setMessages]);

  const loadNewer = useCallback(async () => {
    const cur = useWorkspaces.getState().byWs[wid]?.messages[cid];
    const last = cur?.items.at(-1);
    if (!cur?.hasMoreAfter || busy.current || !last) return;
    busy.current = true;
    try {
      const page = await api<ListMessagesResponse>('GET', `${path}?after=${last.seq}`);
      setMessages(wid, cid, page, 'newer');
    } finally {
      busy.current = false;
    }
  }, [wid, cid, path, setMessages]);

  /** seq 메시지를 가운데 두고 앞뒤를 불러와 목록을 바꾼다 (MSG-09 메시지 링크) */
  const jumpTo = useCallback(
    async (seq: number) => {
      const page = await api<ListMessagesResponse>('GET', `${path}?around=${seq}`);
      setMessages(wid, cid, page, 'replace');
      setError(null);
    },
    [wid, cid, path, setMessages],
  );

  /** 최신 페이지로 바꾼다 (중간을 보다가 "최신 메시지로") */
  const loadLatest = useCallback(async () => {
    const page = await api<ListMessagesResponse>('GET', path);
    setMessages(wid, cid, page, 'replace');
  }, [wid, cid, path, setMessages]);

  /** UX-01 첫 페이지를 다시 불러온다 ([다시 시도]) */
  const retryLoad = useCallback(() => {
    setError(null);
    setAttempt((n) => n + 1);
  }, []);

  return {
    list: stale ? undefined : list,
    error,
    loadOlder,
    loadNewer,
    loadingOlder,
    jumpTo,
    loadLatest,
    retryLoad,
  };
}
