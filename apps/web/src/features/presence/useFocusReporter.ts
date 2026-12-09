import { TIMINGS, type PresenceDto } from '@weave/shared';
import { useEffect, useRef } from 'react';
import { api } from '../../api/client';
import { realtime } from '../../realtime/socket';
import { useWorkspaces } from '../../stores/workspace';
import { viewing } from '../../lib/viewing';

export type FocusState = 'active' | 'idle' | 'hidden';

/** PRES-01 탭이 숨겨졌으면 hidden, 입력이 10분 없으면 idle, 아니면 active */
export function focusState(o: { hidden: boolean; lastInputAt: number; now: number }): FocusState {
  if (o.hidden) return 'hidden';
  return o.now - o.lastInputAt >= TIMINGS.presenceAwayAfterMs ? 'idle' : 'active';
}

/** 지금 상태와 보고 있는 대화방을 focus 프레임으로 알린다(바뀔 때만, 재연결 때 다시) */
export function useFocusReporter(wid: string | undefined, channelId: string | undefined) {
  const last = useRef(Date.now());
  useEffect(() => {
    viewing.channelId = channelId ?? null;
    const report = () =>
      realtime.sendFocus(
        focusState({
          hidden: document.visibilityState === 'hidden',
          lastInputAt: last.current,
          now: Date.now(),
        }),
        wid ?? null,
        channelId ?? null,
      );
    const input = () => {
      const wasIdle = Date.now() - last.current >= TIMINGS.presenceAwayAfterMs;
      last.current = Date.now();
      if (wasIdle) report();
    };
    report();
    document.addEventListener('visibilitychange', report);
    window.addEventListener('keydown', input, { passive: true });
    window.addEventListener('pointerdown', input, { passive: true });
    window.addEventListener('mousemove', input, { passive: true });
    const timer = setInterval(report, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', report);
      window.removeEventListener('keydown', input);
      window.removeEventListener('pointerdown', input);
      window.removeEventListener('mousemove', input);
      clearInterval(timer);
    };
  }, [wid, channelId]);
}

/** PRES-01 수동 자리비움 / 자동 */
export async function setManualAway(wid: string, away: boolean) {
  useWorkspaces.getState().setManualAway(wid, away);
  const r = await api<PresenceDto>('PUT', '/me/presence', { manual: away ? 'away' : 'auto' });
  for (const id of Object.keys(useWorkspaces.getState().byWs))
    useWorkspaces.getState().setManualAway(id, r.manualAway);
}
