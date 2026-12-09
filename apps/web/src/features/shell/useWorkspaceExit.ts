import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { BootstrapResponse, WorkspaceListItemDto } from '@weave/shared';
import { api, ApiError } from '../../api/client';
import { useEffect } from 'react';
import { useNavigate, useParams, type NavigateFunction } from 'react-router';
import { t } from '../../i18n';
import { clearFileUrlCache } from '../../lib/fileUrls';
import { outbox } from '../../lib/outbox';
import { useSession } from '../../stores/session';
import { useShellNotice } from '../../stores/shellNotice';
import { useWorkspaces, type InactiveStatus } from '../../stores/workspace';
import { qk } from './useWorkspaceData';

/**
 * ADM-02/WS-06 내가 워크스페이스에서 빠졌을 때(비활성화 이벤트, 나가기 이벤트 또는 나가기 응답):
 * 레일 목록에서 빼고, 보고 있었다면 다른 워크스페이스(없으면 워크스페이스 선택 화면)로 옮기고 안내한다.
 * 같은 워크스페이스로 두 번 불려도 결과가 같다(이미 뺐으면 안내만 한 번)
 */
/**
 * 이미 처리한 워크스페이스 (wid → 시각). 같은 이탈이 여러 경로로 와도(이벤트·ready 확인·bootstrap 404) 한 번만 처리해
 * 첫 이유와 이름이 든 안내를 지킨다. 다시 초대받아 들어온 뒤 또 빠지는 경우를 위해 잠시만 기억한다
 */
const exited = new Map<string, number>();
const EXIT_DEDUPE_MS = 60_000;
/** 테스트용 */
export const resetExitedForTest = () => exited.clear();

export function exitWorkspace(
  qc: QueryClient,
  navigate: NavigateFunction,
  currentWid: string | undefined,
  wid: string,
  reason: InactiveStatus,
  /** 이 기기가 모르는 워크스페이스라도(새로고침 뒤 bootstrap 404) 화면을 옮긴다 */
  force = false,
) {
  const at = exited.get(wid);
  if (at !== undefined && Date.now() - at < EXIT_DEDUPE_MS) {
    // 두 번째 호출: 안내·정리는 다시 하지 않고, 아직 그 주소에 있으면 옮기기만 한다
    if (currentWid === wid) {
      const left = qc
        .getQueryData<WorkspaceListItemDto[]>(qk.workspaces)
        ?.filter((w) => w.id !== wid);
      navigate(left?.[0] ? `/w/${left[0].id}` : '/', { replace: true });
    }
    return;
  }
  const store = useWorkspaces.getState();
  const list = qc.getQueryData<WorkspaceListItemDto[]>(qk.workspaces);
  const name = store.byWs[wid]?.workspace.name ?? list?.find((w) => w.id === wid)?.name;
  const known = !!store.byWs[wid] || !!list?.some((w) => w.id === wid);
  if (!known && !force) return;
  exited.set(wid, Date.now());
  const rest = (list ?? []).filter((w) => w.id !== wid);
  if (list) qc.setQueryData<WorkspaceListItemDto[]>(qk.workspaces, rest);
  if (currentWid === wid) navigate(rest[0] ? `/w/${rest[0].id}` : '/', { replace: true });
  store.drop(wid);
  // 주소를 옮긴 뒤에 지운다 (지금 화면이 옛 bootstrap을 다시 받지 않게).
  // 이 워크스페이스의 쿼리(bootstrap·관리자 목록·채널 목록 등 키 두 번째가 wid)를 모두 버린다
  setTimeout(() => qc.removeQueries({ predicate: (q) => q.queryKey[1] === wid }), 0);
  // 보내지 못한 메시지(다시 보내도 거절된다)와 파일 서명 URL 캐시도 버린다
  const me = useSession.getState().me?.id;
  if (me) void outbox.removeWorkspace(me, wid).catch(() => {});
  clearFileUrlCache();
  void qc.invalidateQueries({ queryKey: qk.workspaces });
  useShellNotice
    .getState()
    .show(
      name
        ? t(reason === 'deactivated' ? 'member.youWereDeactivated' : 'member.youLeft', { name })
        : t('member.workspaceUnavailable'),
    );
}

/**
 * RT-03 보강(보안 검토): 연결이 끊긴 사이 비활성화되면 그 이벤트를 받지 못한다.
 * 다시 연결해 받은 `ready.cursors`에 없는(구독되지 않은) 불러온 워크스페이스는 bootstrap을 다시 받아 확인하고,
 * 404·403이면 빠진 것으로 처리한다. 성공하면 새 bootstrap을 스토어에 넣는다
 */
export async function verifyMembership(
  qc: QueryClient,
  wid: string,
): Promise<'ok' | 'gone' | 'unknown'> {
  try {
    // 화면의 bootstrap 쿼리(qk.bootstrap)로 받지 않는다: 실패하면 그 쿼리가 오류 상태가 되어 셸이 이탈을 한 번 더 처리했다(QA)
    const b = await api<BootstrapResponse>('GET', `/workspaces/${wid}/bootstrap`);
    qc.setQueryData(qk.bootstrap(wid), b);
    useWorkspaces.getState().load(b);
    return 'ok';
  } catch (e) {
    return isGone(e) ? 'gone' : 'unknown';
  }
}

/** bootstrap이 404(멤버 아님)·403(비활성화)이면 이 워크스페이스에서 빠진 것이다 */
export const isGone = (e: unknown) =>
  e instanceof ApiError && (e.status === 404 || e.status === 403);

/** 스토어에 `removed`가 생긴 워크스페이스를 닫는다 (reduceEvent는 화면 이동을 하지 않는다) */
export function useWorkspaceExit() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { wid } = useParams();
  const removed = useWorkspaces((s) =>
    Object.values(s.byWs)
      .filter((w) => w.removed)
      .map((w) => `${w.wid}:${w.removed}`)
      .join(','),
  );
  useEffect(() => {
    if (!removed) return;
    for (const item of removed.split(',')) {
      const [id, reason] = item.split(':') as [string, InactiveStatus];
      exitWorkspace(qc, navigate, wid, id, reason);
    }
  }, [removed, qc, navigate, wid]);
}
