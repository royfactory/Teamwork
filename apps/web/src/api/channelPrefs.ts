import type { ChannelPrefsDto, UpdateChannelPrefsBody } from '@weave/shared';
import { useWorkspaces } from '../stores/workspace';
import { api } from './client';

/**
 * CH-08 음소거 등 대화방 설정: 바로 반영하고(낙관적), 서버 응답으로 확정한다. 실패하면 되돌린다.
 * 다른 기기에는 channel.prefs_updated 이벤트로 반영된다
 */
export async function updateChannelPrefs(
  wid: string,
  cid: string,
  body: UpdateChannelPrefsBody,
): Promise<void> {
  const s = useWorkspaces.getState();
  const before = s.byWs[wid]?.channels[cid];
  if (!before) return;
  s.setPrefs(wid, cid, body);
  try {
    const r = await api<ChannelPrefsDto>('PATCH', `/workspaces/${wid}/channels/${cid}/me`, body);
    useWorkspaces.getState().setPrefs(wid, cid, { muted: r.muted, notify: r.notify });
  } catch (e) {
    useWorkspaces.getState().setPrefs(wid, cid, { muted: before.muted, notify: before.notify });
    throw e;
  }
}
