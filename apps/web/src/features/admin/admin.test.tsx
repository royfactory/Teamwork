import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AdminMemberDto, BootstrapResponse, UserDto } from '@weave/shared';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import type * as Client from '../../api/client';
import { useSession } from '../../stores/session';
import { useShellNotice } from '../../stores/shellNotice';
import { useWorkspaces } from '../../stores/workspace';

const api = vi.fn();
vi.mock('../../api/client', async (orig) => ({
  ...(await orig<typeof Client>()),
  api: (...a: unknown[]) => api(...a),
}));
const { default: AdminPage } = await import('./AdminPage');
const { LeaveWorkspaceDialog } = await import('../dialogs/LeaveWorkspaceDialog');
const { qk } = await import('../shell/useWorkspaceData');
const { resetExitedForTest } = await import('../shell/useWorkspaceExit');

const W = '0190f0b6-0000-7000-8000-00000000000a';
const W2 = '0190f0b6-0000-7000-8000-00000000000b';
const ME = '0190f0b6-0000-7000-8000-000000000001';
const BOB = '0190f0b6-0000-7000-8000-000000000002';
const ADA = '0190f0b6-0000-7000-8000-000000000003';

const user = (id: string, name: string): UserDto => ({
  id,
  email: `${name}@sae-a.test`,
  name,
  displayName: null,
  title: null,
  timezone: 'Asia/Seoul',
  avatarUrl: null,
  statusEmoji: null,
  statusText: null,
});
const member = (
  u: UserDto,
  role: AdminMemberDto['role'],
  status: AdminMemberDto['status'] = 'active',
): AdminMemberDto => ({
  user: u,
  role,
  status,
  joinedAt: '2026-12-01T00:00:00.000Z',
  lastActiveAt: null,
  deactivatedAt: null,
});
const settings = {
  whoCanInvite: 'members' as const,
  whoCanCreateChannels: 'members' as const,
  maxFileSizeMb: 100,
  defaultChannelIds: [],
};
const boot = (role: 'owner' | 'admin' | 'member'): BootstrapResponse => ({
  workspace: { id: W, name: '세아', slug: 'sae-a', iconUrl: null, role, ownerId: ME, settings },
  me: { userId: ME, role },
  channels: [],
  users: [user(ME, '나'), user(BOB, '밥'), user(ADA, '에이다')],
  eventSeq: 1,
});
const membersResponse = (myRole: AdminMemberDto['role']) => ({
  members: [
    member(user(ME, '나'), myRole),
    member(user(BOB, '밥'), 'member'),
    member(user(ADA, '에이다'), 'admin'),
  ],
  nextCursor: null,
});

function Where() {
  const l = useLocation();
  return <p data-testid="where">{`${l.pathname}${l.search}`}</p>;
}

const show = (path = `/w/${W}/admin?tab=members`, qc = new QueryClient()) =>
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/w/:wid/admin" element={<AdminPage />} />
          <Route path="*" element={null} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  resetExitedForTest();
  api.mockReset();
  useWorkspaces.setState({ byWs: {} });
  useShellNotice.setState({ notice: null });
});

describe('ADM-01 관리 화면 진입', () => {
  it('ADM-01 일반 멤버는 관리 화면을 볼 수 없다 (요청도 보내지 않는다)', () => {
    useWorkspaces.getState().load(boot('member'));
    show();
    expect(screen.getByRole('alert')).toHaveTextContent('관리자와 소유자만');
    expect(api).not.toHaveBeenCalled();
  });
});

describe('ADM-01 ADM-02 멤버 목록', () => {
  it('ADM-01 이름·이메일·역할·상태·가입일·마지막 활동을 표로 보여주고, 검색어를 서버에 보낸다', async () => {
    useWorkspaces.getState().load(boot('owner'));
    api.mockResolvedValue(membersResponse('owner'));
    show();
    const table = await screen.findByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['이름', '이메일', '역할', '상태', '가입일', '마지막 활동', '관리']);
    expect(within(table).getByRole('rowheader', { name: /밥/ })).toBeInTheDocument();
    expect(within(table).getByText('밥@sae-a.test')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: '멤버 검색' }), {
      target: { value: '밥' },
    });
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('GET', `/workspaces/${W}/members?q=%EB%B0%A5`),
    );
    fireEvent.change(screen.getByRole('combobox', { name: '상태' }), {
      target: { value: 'deactivated' },
    });
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        'GET',
        `/workspaces/${W}/members?q=%EB%B0%A5&status=deactivated`,
      ),
    );
  });

  it('ADM-01 관리자는 역할을 바꿀 수 없고 일반 멤버만 비활성화할 수 있다 (관리자 줄에는 메뉴 없음)', async () => {
    useWorkspaces.getState().load(boot('admin'));
    api.mockResolvedValue(membersResponse('admin'));
    show();
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: '에이다 관리' })).toBeNull();
    expect(screen.queryByRole('button', { name: '나 관리' })).toBeNull();
    fireEvent.pointerDown(screen.getByRole('button', { name: '밥 관리' }), {
      button: 0,
      ctrlKey: false,
    });
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByText('관리자로 지정')).toBeNull();
    expect(within(menu).queryByText('소유권 이전…')).toBeNull();
    expect(within(menu).getByText('비활성화')).toBeInTheDocument();
  });

  it('ADM-02 UX-03 비활성화는 확인 대화상자를 거친 뒤 PATCH하고, 응답으로 그 줄을 바꾼다', async () => {
    useWorkspaces.getState().load(boot('owner'));
    api.mockImplementation(async (method: string) =>
      method === 'GET'
        ? membersResponse('owner')
        : member(user(BOB, '밥'), 'member', 'deactivated'),
    );
    show();
    await screen.findByRole('table');
    fireEvent.pointerDown(screen.getByRole('button', { name: '밥 관리' }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: '비활성화' }));
    const dialog = await screen.findByRole('dialog', { name: '밥님을 비활성화할까요?' });
    expect(api).not.toHaveBeenCalledWith('PATCH', expect.anything(), expect.anything());
    fireEvent.click(within(dialog).getByRole('button', { name: '비활성화' }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('PATCH', `/workspaces/${W}/members/${BOB}`, {
        status: 'deactivated',
      }),
    );
    expect(await screen.findByText('밥님을 비활성화했습니다.')).toBeInTheDocument();
    const row = screen.getByRole('rowheader', { name: /밥/ }).closest('tr')!;
    expect(within(row).getByText('비활성화됨')).toBeInTheDocument();
    // QA 1: 대화상자가 닫히면 그 줄의 메뉴 버튼으로 포커스가 돌아온다 (메뉴 항목은 이미 없다)
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '밥 관리' })),
    );
  });

  it('ADM-01 소유자는 관리자를 지정할 수 있다', async () => {
    useWorkspaces.getState().load(boot('owner'));
    api.mockImplementation(async (method: string) =>
      method === 'GET' ? membersResponse('owner') : member(user(BOB, '밥'), 'admin'),
    );
    show();
    await screen.findByRole('table');
    fireEvent.pointerDown(screen.getByRole('button', { name: '밥 관리' }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: '관리자로 지정' }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('PATCH', `/workspaces/${W}/members/${BOB}`, {
        role: 'admin',
      }),
    );
  });
});

describe('ADM-01 멤버 목록 페이지·낭독 (디자인 검토 H1·M1·M2·L6)', () => {
  const page = (ids: [string, string][], nextCursor: string | null) => ({
    members: ids.map(([id, n]) => member(user(id, n), 'member')),
    nextCursor,
  });
  const IDS = Array.from({ length: 3 }, (_, i) => `0190f0b6-0000-7000-8000-0000000001${i}0`);

  it('ADM-01 결과 수를 늘 있는 status 영역이 읽고, "더 보기" 뒤에는 첫 새 줄로 포커스를 옮긴다', async () => {
    useWorkspaces.getState().load(boot('admin'));
    api.mockImplementation(async (_m: string, path: string) =>
      path.includes('cursor=c1')
        ? page(
            [
              [IDS[1]!, '나중1'],
              [IDS[2]!, '나중2'],
            ],
            null,
          )
        : page([[IDS[0]!, '처음']], 'c1'),
    );
    show();
    await screen.findByRole('table');
    expect(screen.getAllByRole('status').some((r) => r.textContent === '1명 표시됨, 더 있음')).toBe(
      true,
    );
    expect(
      screen.getByRole('table', { name: '멤버 목록: 1명 표시됨, 더 있음' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));
    const first = await screen.findByRole('rowheader', { name: /나중1/ });
    await waitFor(() => expect(document.activeElement).toBe(first));
    expect(screen.getAllByRole('status').some((r) => r.textContent === '3명 표시됨')).toBe(true);
  });

  it('ADM-01 "더 보기"가 실패하면 표는 그대로 두고 버튼 옆에 이유와 다시 시도', async () => {
    useWorkspaces.getState().load(boot('admin'));
    let fail = true;
    api.mockImplementation(async (_m: string, path: string) => {
      if (!path.includes('cursor=c1')) return page([[IDS[0]!, '처음']], 'c1');
      if (fail) throw new ApiError(0, 'NETWORK', 'x');
      return page([[IDS[1]!, '나중1']], null);
    });
    show(undefined, new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));
    const retry = await screen.findByRole('button', { name: '다시 시도' });
    expect(retry.parentElement!.querySelector('[role="alert"]')).toHaveTextContent(/.+/);
    expect(screen.getByRole('table')).toBeInTheDocument();
    fail = false;
    fireEvent.click(retry);
    expect(await screen.findByRole('rowheader', { name: /나중1/ })).toBeInTheDocument();
  });

  it('ADM-01 필터를 건 결과가 비면 "필터 초기화"', async () => {
    useWorkspaces.getState().load(boot('admin'));
    api.mockImplementation(async (_m: string, path: string) =>
      path.includes('role=') ? { members: [], nextCursor: null } : membersResponse('admin'),
    );
    show();
    await screen.findByRole('table');
    fireEvent.change(screen.getByRole('combobox', { name: '역할' }), {
      target: { value: 'owner' },
    });
    fireEvent.click(await screen.findByRole('button', { name: '필터 초기화' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '역할' })).toHaveValue('');
  });

  it('ADM-02 처리 중에도 메뉴 버튼은 그 자리에 남고 옆에 스피너', async () => {
    useWorkspaces.getState().load(boot('owner'));
    let resolve!: (v: unknown) => void;
    api.mockImplementation((method: string) =>
      method === 'GET'
        ? Promise.resolve(membersResponse('owner'))
        : new Promise((r) => (resolve = r)),
    );
    show();
    await screen.findByRole('table');
    fireEvent.pointerDown(screen.getByRole('button', { name: '밥 관리' }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: '관리자로 지정' }));
    expect(await screen.findByLabelText('밥 변경 중')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '밥 관리' })).toBeInTheDocument();
    resolve(member(user(BOB, '밥'), 'admin'));
    await waitFor(() => expect(screen.queryByLabelText('밥 변경 중')).toBeNull());
  });
});

describe('ADM-01 소유권 이전', () => {
  const openTransfer = async () => {
    show();
    await screen.findByRole('table');
    fireEvent.pointerDown(screen.getByRole('button', { name: '밥 관리' }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: '소유권 이전…' }));
    return screen.findByRole('dialog', { name: '소유권 이전' });
  };

  it('ADM-01 비밀번호가 틀리면(403) 양식에 오류를 보여주고 로그아웃하지 않는다', async () => {
    useWorkspaces.getState().load(boot('owner'));
    useSession.setState({ status: 'authed', me: { ...user(ME, '나') } as never });
    api.mockImplementation(async (method: string) => {
      if (method === 'GET') return membersResponse('owner');
      throw new ApiError(403, 'PASSWORD_CONFIRMATION_FAILED', 'bad');
    });
    const dialog = await openTransfer();
    fireEvent.change(within(dialog).getByLabelText('내 비밀번호'), { target: { value: 'wrong' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '소유권 이전' }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText('내 비밀번호')).toHaveAttribute('aria-invalid', 'true'),
    );
    const field = within(dialog).getByLabelText('내 비밀번호');
    expect(field).toHaveAccessibleDescription(/비밀번호가 맞지 않습니다/);
    // Enter 제출처럼 포커스가 움직이지 않아도 alert로 한 번 읽힌다 (M3)
    expect(
      within(dialog)
        .getAllByRole('alert')
        .some((a) => a.textContent?.includes('비밀번호가 맞지 않습니다')),
    ).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(api).toHaveBeenCalledWith('POST', `/workspaces/${W}/transfer-ownership`, {
      userId: BOB,
      password: 'wrong',
    });
    expect(useSession.getState().status).toBe('authed');
    expect(screen.getByRole('dialog', { name: '소유권 이전' })).toBeInTheDocument();
  });

  it('ADM-01 비밀번호 없이 제출하면 입력란으로 포커스를 옮기고 오류를 읽는다', async () => {
    useWorkspaces.getState().load(boot('owner'));
    api.mockResolvedValue(membersResponse('owner'));
    const dialog = await openTransfer();
    fireEvent.click(within(dialog).getByRole('button', { name: '소유권 이전' }));
    const field = within(dialog).getByLabelText('내 비밀번호');
    expect(document.activeElement).toBe(field);
    expect(
      within(dialog)
        .getAllByRole('alert')
        .some((a) => a.textContent === '비밀번호를 입력하세요.'),
    ).toBe(true);
  });

  it('ADM-01 성공하면 대상은 소유자, 나는 관리자가 된다 (관리 메뉴 다시 평가)', async () => {
    useWorkspaces.getState().load(boot('owner'));
    api.mockImplementation(async (method: string) => {
      if (method === 'GET') return membersResponse('owner');
      return { ...boot('admin').workspace, ownerId: BOB, role: 'admin' };
    });
    const dialog = await openTransfer();
    fireEvent.change(within(dialog).getByLabelText('내 비밀번호'), { target: { value: 'pw' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '소유권 이전' }));
    expect(await screen.findByText(/밥님에게 소유권을 넘겼습니다/)).toBeInTheDocument();
    expect(useWorkspaces.getState().byWs[W]!.me.role).toBe('admin');
    expect(useWorkspaces.getState().byWs[W]!.workspace.ownerId).toBe(BOB);
    const row = screen.getByRole('rowheader', { name: /밥/ }).closest('tr')!;
    expect(within(row).getByText('소유자')).toBeInTheDocument();
  });
});

describe('WS-05 워크스페이스 설정', () => {
  it('WS-05 소유자가 slug를 바꾸면 30일 안내를 보여주고, 바뀐 값만 PATCH한다', async () => {
    useWorkspaces.getState().load(boot('owner'));
    api.mockImplementation(async (method: string, path: string) => {
      if (path.includes('/channels')) return [];
      if (method === 'PATCH') return { ...boot('owner').workspace, slug: 'sae-a-hq' };
      return membersResponse('owner');
    });
    show(`/w/${W}/admin?tab=settings`);
    const slug = await screen.findByLabelText('워크스페이스 주소(slug)');
    fireEvent.change(slug, { target: { value: 'sae-a-hq' } });
    expect(screen.getByText(/30일 동안만 새 주소로 연결/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    // L4 slug 변경은 확인을 한 번 더 받는다
    const confirm = await screen.findByRole('dialog', { name: '워크스페이스 주소를 바꿀까요?' });
    expect(api).not.toHaveBeenCalledWith('PATCH', expect.anything(), expect.anything());
    expect(confirm).toHaveTextContent('/s/sae-a → ');
    fireEvent.click(within(confirm).getByRole('button', { name: '주소 바꾸기' }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('PATCH', `/workspaces/${W}`, { slug: 'sae-a-hq' }),
    );
    expect(useWorkspaces.getState().byWs[W]!.workspace.slug).toBe('sae-a-hq');
  });

  it('WS-05 관리자는 slug를 바꿀 수 없다 (읽기 전용)', async () => {
    useWorkspaces.getState().load(boot('admin'));
    api.mockResolvedValue([]);
    show(`/w/${W}/admin?tab=settings`);
    expect(await screen.findByText('주소는 소유자만 바꿀 수 있습니다.')).toBeInTheDocument();
    expect(screen.queryByLabelText('워크스페이스 주소(slug)')).toBeNull();
  });

  it('WS-05 기본 채널은 공개·보관 안 된 채널만 고를 수 있다 (#general 제외: 항상 들어감)', async () => {
    useWorkspaces.getState().load(boot('admin'));
    const ch = (id: string, name: string, extra = {}) => ({
      id,
      name,
      type: 'public',
      isGeneral: false,
      archivedAt: null,
      joined: true,
      ...extra,
    });
    api.mockResolvedValue([
      ch('g', 'general', { isGeneral: true }),
      ch('a', 'announce'),
      ch('p', 'secret', { type: 'private' }),
      ch('o', 'old', { archivedAt: '2026-01-01T00:00:00.000Z' }),
    ]);
    show(`/w/${W}/admin?tab=settings`);
    const group = await screen.findByRole('group', { name: '기본 채널' });
    await waitFor(() =>
      expect(
        within(group)
          .getAllByRole('checkbox')
          .map((c) => c.parentElement!.textContent),
      ).toEqual(['#announce']),
    );
  });
});

describe('WS-06 워크스페이스 나가기', () => {
  it('WS-06 그사이 소유자가 되어 409 OWNER_MUST_TRANSFER가 오면 안내와 멤버 관리 버튼', async () => {
    api.mockRejectedValue(new ApiError(409, 'OWNER_MUST_TRANSFER', 'owner'));
    renderLeave('member');
    fireEvent.click(screen.getByRole('button', { name: '나가기' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('소유권을 넘기세요');
    expect(screen.getByRole('button', { name: '멤버 관리로 이동' })).toBeInTheDocument();
  });

  const renderLeave = (role: 'owner' | 'member', qc = new QueryClient()) => {
    useWorkspaces.getState().load(boot(role));
    qc.setQueryData(qk.workspaces, [
      {
        id: W,
        name: '세아',
        slug: 'sae-a',
        iconUrl: null,
        role,
        hasUnread: false,
        mentionCount: 0,
      },
      {
        id: W2,
        name: '개발',
        slug: 'dev',
        iconUrl: null,
        role: 'member',
        hasUnread: false,
        mentionCount: 0,
      },
    ]);
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[`/w/${W}/c/x`]}>
          <LeaveWorkspaceDialog open onOpenChange={() => {}} wid={W} workspaceName="세아" />
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return qc;
  };

  it('WS-06 UX-03 확인한 뒤 나가면 다른 워크스페이스로 옮기고 안내한다', async () => {
    api.mockResolvedValue(undefined);
    const qc = renderLeave('member');
    expect(
      screen.getByRole('dialog', { name: '세아 워크스페이스에서 나갈까요?' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '나가기' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`/w/${W2}`));
    expect(api).toHaveBeenCalledWith('POST', `/workspaces/${W}/leave`);
    expect(useWorkspaces.getState().byWs[W]).toBeUndefined();
    expect(qc.getQueryData<{ id: string }[]>(qk.workspaces)!.map((w) => w.id)).toEqual([W2]);
    expect(useShellNotice.getState().notice?.text).toBe('세아 워크스페이스에서 나갔습니다.');
  });

  it('WS-06 소유자에게는 처음부터 이전 안내와 멤버 관리 버튼만 (나가기 버튼 없음)', () => {
    renderLeave('owner');
    const dialog = screen.getByRole('dialog', { name: '세아 워크스페이스에서 나갈까요?' });
    expect(dialog).toHaveAccessibleDescription(
      /먼저 멤버 관리에서 다른 멤버에게 소유권을 넘기세요/,
    );
    expect(within(dialog).queryByRole('button', { name: '나가기' })).toBeNull();
    expect(api).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '멤버 관리로 이동' }));
    expect(screen.getByTestId('where')).toHaveTextContent(`/w/${W}/admin?tab=members`);
    expect(useWorkspaces.getState().byWs[W]).toBeDefined();
  });
});

describe('ADM-02 내가 비활성화됨 (연결은 유지)', () => {
  it('ADM-02 내 member.deactivated를 받으면 그 워크스페이스를 닫고 다른 워크스페이스로 옮기며 안내한다', async () => {
    const { useWorkspaceExit } = await import('../shell/useWorkspaceExit');
    function Exit() {
      useWorkspaceExit();
      return null;
    }
    const qc = new QueryClient();
    useWorkspaces.getState().load(boot('member'));
    qc.setQueryData(qk.workspaces, [
      {
        id: W,
        name: '세아',
        slug: 'sae-a',
        iconUrl: null,
        role: 'member',
        hasUnread: false,
        mentionCount: 0,
      },
      {
        id: W2,
        name: '개발',
        slug: 'dev',
        iconUrl: null,
        role: 'member',
        hasUnread: false,
        mentionCount: 0,
      },
    ]);
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[`/w/${W}/c/x`]}>
          <Routes>
            <Route path="/w/:wid/*" element={<Exit />} />
          </Routes>
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    act(() =>
      useWorkspaces
        .getState()
        .apply({ wid: W, seq: 5, type: 'member.deactivated', data: { userId: ME } }),
    );
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`/w/${W2}`));
    expect(useWorkspaces.getState().byWs[W]).toBeUndefined();
    expect(useShellNotice.getState().notice?.text).toMatch(
      /세아 워크스페이스에서 계정이 비활성화되었습니다/,
    );
  });
});

describe('ADM-02 RT-03 끊긴 사이 비활성화 (보안 검토)', () => {
  it('ADM-02 bootstrap 다시 받기가 403·404면 빠진 것으로 처리하고, 그 워크스페이스 쿼리를 모두 버린다', async () => {
    const { verifyMembership, exitWorkspace } = await import('../shell/useWorkspaceExit');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    useWorkspaces.getState().load(boot('member'));
    qc.setQueryData(['admin-members', W, {}], { pages: [], pageParams: [] });
    qc.setQueryData(['browse', W2], []);
    api.mockRejectedValueOnce(new ApiError(403, 'FORBIDDEN', 'x'));
    expect(await verifyMembership(qc, W)).toBe('gone');
    api.mockResolvedValueOnce(boot('member'));
    expect(await verifyMembership(qc, W)).toBe('ok');
    const navigate = vi.fn();
    exitWorkspace(qc, navigate, W, W, 'deactivated');
    expect(navigate).toHaveBeenCalledWith('/', { replace: true });
    expect(useWorkspaces.getState().byWs[W]).toBeUndefined();
    await waitFor(() => expect(qc.getQueryData(['admin-members', W, {}])).toBeUndefined());
    expect(qc.getQueryData(['browse', W2])).toEqual([]);
  });

  it('ADM-02 새로고침 뒤 모르는 워크스페이스(bootstrap 404)도 force로 화면을 옮기고 안내한다', async () => {
    const { exitWorkspace } = await import('../shell/useWorkspaceExit');
    const qc = new QueryClient();
    const navigate = vi.fn();
    exitWorkspace(qc, navigate, W, W, 'deactivated');
    expect(navigate).not.toHaveBeenCalled();
    exitWorkspace(qc, navigate, W, W, 'deactivated', true);
    expect(navigate).toHaveBeenCalledWith('/', { replace: true });
    expect(useShellNotice.getState().notice?.text).toMatch(/열 수 없습니다/);
  });

  it('ADM-02 같은 이탈이 여러 경로로 와도 한 번만 처리하고 첫 이유·이름이 든 안내를 지킨다 (QA 2)', async () => {
    const { exitWorkspace } = await import('../shell/useWorkspaceExit');
    const qc = new QueryClient();
    useWorkspaces.getState().load(boot('member'));
    const navigate = vi.fn();
    exitWorkspace(qc, navigate, W, W, 'deactivated');
    const first = useShellNotice.getState().notice;
    expect(first?.text).toMatch(/세아 워크스페이스에서 계정이 비활성화되었습니다/);
    exitWorkspace(qc, navigate, W, W, 'deactivated', true);
    expect(useShellNotice.getState().notice).toBe(first);
  });
});
