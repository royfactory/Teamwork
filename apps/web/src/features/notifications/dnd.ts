import type { DndDto, DndSchedule } from '@weave/shared';
import { api } from '../../api/client';
import { useSession } from '../../stores/session';
import { useWorkspaces } from '../../stores/workspace';

// NOTI-05 방해금지. 응답의 activeUntil이 UserDto.dndUntil과 같다 → 내 화면에 바로 반영한다
// (다른 사람 화면과 내 다른 기기는 user.updated 이벤트로 바뀐다)

export const dndKey = ['me', 'dnd'] as const;

function applyMine(d: DndDto) {
  const me = useSession.getState().me;
  if (!me) return d;
  useSession.setState({ me: { ...me, dndUntil: d.activeUntil } });
  const s = useWorkspaces.getState();
  const byWs = { ...s.byWs };
  for (const [wid, w] of Object.entries(byWs)) {
    const u = w.users[me.id];
    if (u) byWs[wid] = { ...w, users: { ...w.users, [me.id]: { ...u, dndUntil: d.activeUntil } } };
  }
  useWorkspaces.setState({ byWs });
  return d;
}

export const getDnd = () => api<DndDto>('GET', '/me/dnd');
export const setDnd = (until: string) => api<DndDto>('PUT', '/me/dnd', { until }).then(applyMine);
export const clearDnd = () => api<DndDto>('DELETE', '/me/dnd').then(applyMine);
export const setDndSchedule = (schedule: DndSchedule | null) =>
  api<DndDto>('PUT', '/me/dnd/schedule', { schedule }).then(applyMine);
