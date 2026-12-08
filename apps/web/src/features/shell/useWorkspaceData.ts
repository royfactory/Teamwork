import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { BootstrapResponse, ChannelBrowserQuery, WorkspaceListItemDto } from '@weave/shared';
import { useCallback, useEffect, useRef } from 'react';
import { api } from '../../api/client';
import { realtime } from '../../realtime/socket';
import { useRail } from '../../stores/rail';
import { useWorkspaces } from '../../stores/workspace';
import { restore as restoreOutbox } from '../channel/sendQueue';

export const qk = {
  workspaces: ['workspaces'] as const,
  bootstrap: (wid: string) => ['bootstrap', wid] as const,
  /** 접두어로 무효화할 수 있게 정렬은 마지막에 둔다 */
  browse: (wid: string, sort?: ChannelBrowserQuery['sort']) =>
    (sort ? ['browse', wid, sort] : ['browse', wid]) as readonly string[],
  members: (wid: string, cid: string) => ['members', wid, cid] as const,
  sessions: ['me', 'sessions'] as const,
};

/** WS-02 레일: 내 워크스페이스 + 안 읽음 요약. 요약은 레일 스토어로 넘겨 이벤트로 갱신한다 */
export function useMyWorkspaces() {
  const q = useQuery({
    queryKey: qk.workspaces,
    queryFn: () => api<WorkspaceListItemDto[]>('GET', '/workspaces'),
  });
  useEffect(() => {
    if (q.data) useRail.getState().setFromServer(q.data);
  }, [q.data]);
  return q;
}

/** bootstrap을 받아 스토어에 넣고, 실시간 커서를 다시 알린다 (04 §6.3). 보내지 못한 메시지도 되살린다 (RT-05) */
export function useBootstrap(wid: string | undefined) {
  const load = useWorkspaces((s) => s.load);
  const q = useQuery({
    queryKey: qk.bootstrap(wid ?? ''),
    queryFn: () => api<BootstrapResponse>('GET', `/workspaces/${wid}/bootstrap`),
    enabled: !!wid,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  useEffect(() => {
    if (q.data) {
      load(q.data);
      realtime.resubscribe();
      void restoreOutbox(q.data.workspace.id, q.data.me.userId);
    }
  }, [q.data, load]);
  return q;
}

/** 커서가 보관 기간 밖이면 전체를 다시 불러온다 (RT-03 resync) */
export function useResync() {
  const qc = useQueryClient();
  return (wid: string) => {
    useWorkspaces.getState().clearMessages(wid);
    void qc.invalidateQueries({ queryKey: qk.bootstrap(wid) });
  };
}

/**
 * 안 불러온 워크스페이스의 레일 요약을 이벤트만으로 맞출 수 없을 때(다른 기기에서 읽음 등) 요약만 다시 받는다.
 * 짧은 시간에 여러 번 와도(모두 읽음 → 대화방마다 이벤트) 한 번만 요청한다
 */
export function useSummaryRefresh() {
  const qc = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  return useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void qc.invalidateQueries({ queryKey: qk.workspaces }), 500);
  }, [qc]);
}
