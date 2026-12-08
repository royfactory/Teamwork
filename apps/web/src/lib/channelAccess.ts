import type { ChannelDto } from '@weave/shared';
import { create } from 'zustand';
import { api } from '../api/client';

// MSG-04 채널 링크: 사이드바에 없는 채널은 접근할 수 있는지 한 번 물어 본다(공개 채널이면 이름을 받는다).
// 확인 전·접근 불가(404)면 "비공개 채널"로 보여준다: 작성 시점 이름(label)도 드러내지 않는다

type Entry = ChannelDto | null | 'pending';
export const useChannelAccess = create<{ byId: Record<string, Entry> }>(() => ({ byId: {} }));

export function channelFor(wid: string, id: string): ChannelDto | null | undefined {
  const e = useChannelAccess.getState().byId[id];
  if (e === undefined) {
    useChannelAccess.setState((s) => ({ byId: { ...s.byId, [id]: 'pending' } }));
    api<ChannelDto>('GET', `/workspaces/${wid}/channels/${id}`)
      .then((c) => useChannelAccess.setState((s) => ({ byId: { ...s.byId, [id]: c } })))
      .catch(() => useChannelAccess.setState((s) => ({ byId: { ...s.byId, [id]: null } })));
    return null;
  }
  return e === 'pending' ? null : e;
}
