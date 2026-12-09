import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AdminMemberDto,
  ListMembersResponse,
  MemberStatus,
  UpdateMemberBody,
  WorkspaceRole,
} from '@weave/shared';
import { Avatar, Button, Dialog, IconButton, Menu, Select, Spinner, TextField } from '@weave/ui';
import { MoreHorizontal } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { avatarSrc } from '../../lib/avatar';
import { dateLabel, fullLabel } from '../../lib/format';
import { relativeTime } from '../../lib/time';
import { hasAnyAction, memberActions } from '../../lib/workspacePermissions';
import { onRealtimeEvent } from '../../realtime/socket';
import type { WorkspaceState } from '../../stores/workspace';
import {
  adminMembersKey,
  memberPatchFromEvent,
  membersPath,
  patchMember,
  type MemberFilters,
} from './memberCache';
import { TransferOwnershipDialog } from './TransferOwnershipDialog';

const ROLE_LABEL: Record<WorkspaceRole, () => string> = {
  owner: () => t('role.owner'),
  admin: () => t('role.admin'),
  member: () => t('role.member'),
};
const STATUS_LABEL: Record<MemberStatus, () => string> = {
  active: () => t('memberStatus.active'),
  deactivated: () => t('memberStatus.deactivated'),
  left: () => t('memberStatus.left'),
};

type Notice = { ok: boolean; text: string } | null;

/** 검색어 입력이 멈춘 뒤에 요청한다 */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/**
 * ADM-01 멤버 목록(이름·이메일·역할·상태·가입일·마지막 활동, 검색·역할·상태 필터, 페이지) +
 * 역할 변경(소유자만), ADM-02 비활성화·재활성화(UX-03 확인), 소유권 이전(비밀번호 확인)
 */
export function MembersPanel({ ws }: { ws: WorkspaceState }) {
  const wid = ws.wid;
  const myRole = ws.me.role;
  const me = ws.me.userId;
  const tz = ws.users[me]?.timezone ?? 'Asia/Seoul';
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [role, setRole] = useState<WorkspaceRole | ''>('');
  const [status, setStatus] = useState<MemberStatus | ''>('');
  const debouncedQ = useDebounced(q, 250);
  const filters: MemberFilters = {
    ...(debouncedQ.trim() ? { q: debouncedQ.trim() } : {}),
    ...(role ? { role } : {}),
    ...(status ? { status } : {}),
  };
  const list = useInfiniteQuery({
    queryKey: adminMembersKey(wid, filters),
    queryFn: ({ pageParam }) =>
      api<ListMembersResponse>('GET', membersPath(wid, filters, pageParam)),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const members = list.data?.pages.flatMap((p) => p.members) ?? [];
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<AdminMemberDto | null>(null);
  const [transfer, setTransfer] = useState<AdminMemberDto | null>(null);
  const captionId = useId();
  const tableRef = useRef<HTMLTableElement>(null);
  /** "더 보기"로 받은 첫 줄의 순번. 그 줄로 포커스를 옮긴다 (버튼이 사라져도 포커스를 잃지 않게) */
  const focusRow = useRef<number | null>(null);
  const filtered = !!(q.trim() || role || status);
  const hasMore = !!list.hasNextPage;
  // 검색·필터 결과 낭독(늘 있는 영역) + 표 caption
  const resultText = !list.data
    ? ''
    : members.length === 0
      ? t('admin.noMembers')
      : hasMore
        ? t('admin.resultCountMore', { count: members.length })
        : t('admin.resultCount', { count: members.length });

  useEffect(() => {
    const i = focusRow.current;
    if (i === null) return;
    const row = tableRef.current?.querySelectorAll<HTMLElement>('tbody th[scope="row"]')[i];
    if (row) {
      focusRow.current = null;
      row.focus();
    }
  }, [members.length]);

  const loadMore = async () => {
    const before = members.length;
    const r = await list.fetchNextPage();
    if (!r.isError) focusRow.current = before;
  };
  /**
   * 메뉴 항목에서 연 대화상자는 닫힐 때 돌아갈 곳(메뉴 항목)이 이미 없다 → 그 줄의 메뉴 버튼으로 보낸다.
   * 동작이 없어져 버튼이 사라졌으면(소유권 이전 뒤 등) 그 줄 머리 칸으로
   */
  const returnFocusTo = (userId: string) => (e: Event) => {
    e.preventDefault();
    const table = tableRef.current;
    const target =
      table?.querySelector<HTMLElement>(`[data-member-menu="${userId}"]`) ??
      table?.querySelector<HTMLElement>(`tr[data-user-id="${userId}"] th[scope="row"]`);
    target?.focus();
  };
  const lastDialogUser = useRef<string | null>(null);

  const resetFilters = () => {
    setQ('');
    setRole('');
    setStatus('');
  };

  // 다른 관리자의 변경·프로필 변경을 목록에 바로 반영한다 (refetch 하지 않는다)
  useEffect(
    () =>
      onRealtimeEvent((e) => {
        if (e.wid !== wid) return;
        const p = memberPatchFromEvent(e);
        if (p) patchMember(qc, wid, p.userId, p.fn);
      }),
    [qc, wid],
  );

  const name = (m: AdminMemberDto) => m.user.displayName ?? m.user.name;

  const update = async (m: AdminMemberDto, body: UpdateMemberBody, done: string) => {
    if (busy) return;
    setBusy(m.user.id);
    setNotice(null);
    try {
      const r = await api<AdminMemberDto>('PATCH', `/workspaces/${wid}/members/${m.user.id}`, body);
      patchMember(qc, wid, m.user.id, () => r);
      setNotice({ ok: true, text: done });
    } catch (e) {
      setNotice({ ok: false, text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="flex flex-col gap-4" aria-labelledby={captionId}>
      <h3 id={captionId} className="sr-only">
        {t('admin.members')}
      </h3>
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          className="min-w-56 flex-1"
          label={t('admin.search')}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('admin.searchPlaceholder')}
          maxLength={100}
        />
        <Select
          label={t('admin.filterRole')}
          value={role}
          onChange={(e) => setRole(e.target.value as WorkspaceRole | '')}
          options={[
            { value: '', label: t('admin.all') },
            { value: 'owner', label: t('role.owner') },
            { value: 'admin', label: t('role.admin') },
            { value: 'member', label: t('role.member') },
          ]}
        />
        <Select
          label={t('admin.filterStatus')}
          value={status}
          onChange={(e) => setStatus(e.target.value as MemberStatus | '')}
          options={[
            { value: '', label: t('admin.statusDefault') },
            { value: 'active', label: t('memberStatus.active') },
            { value: 'deactivated', label: t('memberStatus.deactivated') },
            { value: 'left', label: t('memberStatus.left') },
          ]}
        />
      </div>
      {/* M2 결과 수·빈 결과 (늘 있는 영역, 내용만 바꾼다) */}
      <p role="status" className="sr-only">
        {resultText}
      </p>
      {/* 알림 영역은 늘 두고 내용만 바꾼다(낭독). 비어 있을 때 간격이 한 번만 생기게 묶는다 */}
      <div>
        <div role="status">
          {notice?.ok && (
            <p className="rounded-md bg-mention px-3 py-2 text-sm text-fg">{notice.text}</p>
          )}
        </div>
        <div role="alert">
          {notice && !notice.ok && (
            <p className="rounded-md border border-danger px-3 py-2 text-sm text-fg-danger">
              {notice.text}
            </p>
          )}
        </div>
      </div>
      {list.isLoading ? (
        <Spinner label={t('common.loading')} />
      ) : list.isError && !list.data ? (
        <div role="alert" className="text-sm text-fg-danger">
          {errorText(list.error)}{' '}
          <Button size="sm" variant="ghost" onClick={() => void list.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      ) : members.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-6 text-sm text-fg-muted">
          <p>{t('admin.noMembers')}</p>
          {filtered && (
            <Button size="sm" variant="secondary" onClick={resetFilters}>
              {t('admin.resetFilters')}
            </Button>
          )}
        </div>
      ) : (
        // UX-04 좁은 화면에서는 표를 가로로 스크롤한다. 스크롤 영역은 키보드로도 옮길 수 있게 포커스를 받는다 (UX-06)
        <div
          role="region"
          aria-label={t('admin.tableRegion')}
          tabIndex={0}
          className="relative overflow-x-auto rounded-lg border border-line focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          <table ref={tableRef} className="w-full min-w-[640px] border-collapse text-left text-sm">
            <caption className="sr-only">{t('admin.tableCaption', { result: resultText })}</caption>
            <thead className="bg-subtle text-xs font-semibold text-fg-muted">
              <tr>
                <th scope="col" className="px-3 py-2">
                  {t('admin.col.name')}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t('admin.col.email')}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t('admin.col.role')}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t('admin.col.status')}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t('admin.col.joined')}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t('admin.col.lastActive')}
                </th>
                <th scope="col" className="px-3 py-2">
                  <span className="sr-only">{t('admin.col.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {members.map((m) => {
                const a = memberActions(myRole, me, m);
                const n = name(m);
                return (
                  <tr
                    key={m.user.id}
                    data-user-id={m.user.id}
                    className={m.status === 'active' ? '' : 'text-fg-muted'}
                  >
                    <th
                      scope="row"
                      tabIndex={-1}
                      className="px-3 py-2 font-normal focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
                    >
                      <span className="flex items-center gap-2">
                        <Avatar
                          userId={m.user.id}
                          name={m.user.name}
                          src={avatarSrc(m.user, 24)}
                          size={24}
                        />
                        <span className="min-w-0">
                          <span className="block truncate font-semibold text-fg">
                            {n}
                            {m.user.id === me && (
                              <span className="ml-1 font-normal text-fg-muted">
                                {t('sidebar.you')}
                              </span>
                            )}
                          </span>
                          {m.user.displayName && (
                            <span className="block truncate text-xs text-fg-subtle">
                              {m.user.name}
                            </span>
                          )}
                        </span>
                      </span>
                    </th>
                    <td className="max-w-56 truncate px-3 py-2">{m.user.email}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={
                          m.role === 'member'
                            ? 'text-fg'
                            : 'rounded-full bg-mention px-2 py-0.5 text-xs font-bold text-fg-link'
                        }
                      >
                        {ROLE_LABEL[m.role]()}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={
                          m.status === 'active'
                            ? 'text-fg'
                            : 'rounded-full border border-line-strong px-2 py-0.5 text-xs font-semibold text-fg-muted'
                        }
                      >
                        {STATUS_LABEL[m.status]()}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <time dateTime={m.joinedAt} title={fullLabel(m.joinedAt, tz)}>
                        {dateLabel(m.joinedAt, tz)}
                      </time>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {m.lastActiveAt ? (
                        <time dateTime={m.lastActiveAt} title={fullLabel(m.lastActiveAt, tz)}>
                          {relativeTime(m.lastActiveAt)}
                        </time>
                      ) : (
                        <span className="text-fg-subtle">{t('admin.never')}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {/* 처리 중에도 메뉴 버튼은 그 자리에 둔다(포커스 유지). 스피너는 옆에 */}
                      <span className="inline-flex items-center justify-end gap-1">
                        {busy === m.user.id && <Spinner label={t('admin.updating', { name: n })} />}
                        {hasAnyAction(a) && (
                          <Menu
                            label={t('admin.manageMember', { name: n })}
                            trigger={
                              <IconButton
                                label={t('admin.manageMember', { name: n })}
                                icon={<MoreHorizontal size={16} />}
                                data-member-menu={m.user.id}
                              />
                            }
                            items={[
                              ...(a.makeAdmin
                                ? [
                                    {
                                      key: 'make-admin',
                                      label: t('admin.makeAdmin'),
                                      onSelect: () =>
                                        void update(
                                          m,
                                          { role: 'admin' },
                                          t('admin.madeAdmin', { name: n }),
                                        ),
                                    },
                                  ]
                                : []),
                              ...(a.removeAdmin
                                ? [
                                    {
                                      key: 'remove-admin',
                                      label: t('admin.removeAdmin'),
                                      onSelect: () =>
                                        void update(
                                          m,
                                          { role: 'member' },
                                          t('admin.removedAdmin', { name: n }),
                                        ),
                                    },
                                  ]
                                : []),
                              ...(a.transfer
                                ? [
                                    {
                                      key: 'transfer',
                                      label: t('admin.transfer'),
                                      onSelect: () => {
                                        lastDialogUser.current = m.user.id;
                                        setTransfer(m);
                                      },
                                    },
                                  ]
                                : []),
                              ...(a.reactivate
                                ? [
                                    {
                                      key: 'reactivate',
                                      label: t('admin.reactivate'),
                                      onSelect: () =>
                                        void update(
                                          m,
                                          { status: 'active' },
                                          t('admin.reactivated', { name: n }),
                                        ),
                                    },
                                  ]
                                : []),
                              ...(a.deactivate
                                ? [
                                    {
                                      key: 'deactivate',
                                      label: t('admin.deactivate'),
                                      tone: 'danger' as const,
                                      onSelect: () => {
                                        lastDialogUser.current = m.user.id;
                                        setConfirm(m);
                                      },
                                    },
                                  ]
                                : []),
                            ]}
                          />
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {hasMore && (
        <div className="flex flex-col items-center gap-2">
          {/* M1 다음 페이지 실패: 표는 그대로 두고 버튼 옆에 이유와 다시 시도 */}
          {list.isFetchNextPageError && (
            <p role="alert" className="text-sm text-fg-danger">
              {errorText(list.error)}
            </p>
          )}
          <Button
            variant="secondary"
            size="sm"
            loading={list.isFetchingNextPage}
            onClick={() => void loadMore()}
          >
            {list.isFetchNextPageError ? t('common.retry') : t('admin.loadMore')}
          </Button>
        </div>
      )}
      {/* UX-03 비활성화 확인 */}
      <Dialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        onCloseAutoFocus={(e) => lastDialogUser.current && returnFocusTo(lastDialogUser.current)(e)}
        title={t('admin.deactivateTitle', { name: confirm ? name(confirm) : '' })}
        description={t('admin.deactivateBody')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                const m = confirm!;
                setConfirm(null);
                void update(
                  m,
                  { status: 'deactivated' },
                  t('admin.deactivated', { name: name(m) }),
                );
              }}
            >
              {t('admin.deactivate')}
            </Button>
          </>
        }
      >
        {null}
      </Dialog>
      {transfer && (
        <TransferOwnershipDialog
          wid={wid}
          target={transfer}
          onCloseAutoFocus={returnFocusTo(transfer.user.id)}
          onClose={() => setTransfer(null)}
          onDone={(text) => {
            setTransfer(null);
            setNotice({ ok: true, text });
          }}
        />
      )}
    </section>
  );
}
