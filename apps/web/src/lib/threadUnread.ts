import type { ListThreadsResponse } from '@weave/shared';
import { api } from '../api/client';
import { useWorkspaces } from '../stores/workspace';

// THR-04 / THR-05 사이드바 "스레드" 수.
// 팔로우한 스레드에 새 답글이 와도 서버는 본인용 이벤트를 따로 내지 않고(thread.updated는 대화방 멤버 전체),
// 클라이언트는 모든 스레드의 팔로우 여부를 갖고 있지 않다 → 답글·팔로우 변화가 있으면 수만 다시 받는다(500ms 묶음)

const timers = new Map<string, ReturnType<typeof setTimeout>>();

export function refreshThreadUnread(wid: string, delayMs = 500) {
  clearTimeout(timers.get(wid));
  timers.set(
    wid,
    setTimeout(() => {
      timers.delete(wid);
      api<ListThreadsResponse>('GET', `/workspaces/${wid}/threads?limit=1`)
        .then((r) => {
          if (typeof r?.unreadCount === 'number')
            useWorkspaces.getState().setThreadUnread(wid, r.unreadCount);
        })
        .catch(() => {});
    }, delayMs),
  );
}
