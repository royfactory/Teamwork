import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type {
  AdminMemberDto,
  ListMembersQuery,
  ListMembersResponse,
  WeaveEvent,
} from '@weave/shared';

// ADM-01/02 관리자 멤버 목록 캐시. 응답과 실시간 이벤트를 setQueryData로 반영한다(다시 불러오지 않는다).
// 모든 반영은 멱등이다: 같은 이벤트·응답을 두 번 받아도 결과가 같다.

export type MemberFilters = Pick<ListMembersQuery, 'q' | 'role' | 'status'>;

export const adminMembersKey = (wid: string, f?: MemberFilters) =>
  (f ? ['admin-members', wid, f] : ['admin-members', wid]) as readonly unknown[];

export function membersPath(wid: string, f: MemberFilters, cursor?: string | null): string {
  const p = new URLSearchParams();
  if (f.q?.trim()) p.set('q', f.q.trim());
  if (f.role) p.set('role', f.role);
  if (f.status) p.set('status', f.status);
  if (cursor) p.set('cursor', cursor);
  const qs = p.toString();
  return `/workspaces/${wid}/members${qs ? `?${qs}` : ''}`;
}

type Pages = InfiniteData<ListMembersResponse, string | null>;

/** 목록 모든 페이지에서 userId인 줄을 고친다 */
export function patchPages(
  data: Pages | undefined,
  userId: string,
  fn: (m: AdminMemberDto) => AdminMemberDto,
): Pages | undefined {
  if (!data) return data;
  let changed = false;
  const pages = data.pages.map((p) => {
    if (!p.members.some((m) => m.user.id === userId)) return p;
    changed = true;
    return { ...p, members: p.members.map((m) => (m.user.id === userId ? fn(m) : m)) };
  });
  return changed ? { ...data, pages } : data;
}

export function patchMember(
  qc: QueryClient,
  wid: string,
  userId: string,
  fn: (m: AdminMemberDto) => AdminMemberDto,
) {
  qc.setQueriesData<Pages>({ queryKey: adminMembersKey(wid) }, (d) => patchPages(d, userId, fn));
}

/** 실시간 이벤트 → 멤버 한 줄의 새 값 (해당 없으면 null) */
export function memberPatchFromEvent(
  e: WeaveEvent,
): { userId: string; fn: (m: AdminMemberDto) => AdminMemberDto } | null {
  switch (e.type) {
    case 'member.role_changed':
      return { userId: e.data.userId, fn: (m) => ({ ...m, role: e.data.role }) };
    case 'member.deactivated':
      return {
        userId: e.data.userId,
        fn: (m) =>
          m.status === 'deactivated'
            ? m
            : { ...m, status: 'deactivated', deactivatedAt: new Date().toISOString() },
      };
    case 'member.reactivated':
      return {
        userId: e.data.user.id,
        fn: (m) => ({
          ...m,
          user: e.data.user,
          role: e.data.role,
          status: 'active',
          deactivatedAt: null,
        }),
      };
    case 'member.left':
      return { userId: e.data.userId, fn: (m) => ({ ...m, status: 'left' }) };
    case 'user.updated':
      return { userId: e.data.user.id, fn: (m) => ({ ...m, user: e.data.user }) };
    default:
      return null;
  }
}
