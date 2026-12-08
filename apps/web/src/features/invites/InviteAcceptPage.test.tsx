import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import type * as Client from '../../api/client';

const api = vi.fn();
vi.mock('../../api/client', async (orig) => ({
  ...(await orig<typeof Client>()),
  api: (...a: unknown[]) => api(...a),
}));
const { InviteAcceptPage } = await import('./InviteAcceptPage');

const W = '0190f0b6-0000-7000-8000-00000000000a';
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/invite/tok123']}>
        <Routes>
          <Route path="/invite/:token" element={<InviteAcceptPage />} />
          <Route path="/w/:wid" element={<p>워크스페이스 화면</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => api.mockReset());

describe('WS-03 초대 수락 화면', () => {
  it('WS-03 이미 멤버가 쓴 링크를 다시 열면 오류가 아니라 "이미 멤버" + 워크스페이스 열기', async () => {
    api.mockResolvedValueOnce({
      kind: 'link',
      workspace: { id: W, name: '세아상역', slug: 'sae-a', iconUrl: null },
      invitedBy: null,
      email: null,
      expiresAt: null,
      alreadyMember: true,
    });
    show();
    expect(await screen.findByText('이미 이 워크스페이스의 멤버입니다.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: '참여하기' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '워크스페이스 열기' }));
    expect(await screen.findByText('워크스페이스 화면')).toBeInTheDocument();
    expect(api).toHaveBeenCalledTimes(1); // 수락 요청 없이 바로 이동
  });

  it('WS-03 멤버가 아니고 만료·폐기된 초대(410)는 오류 화면', async () => {
    api.mockRejectedValueOnce(new ApiError(410, 'INVITE_INVALID', 'gone'));
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '초대가 만료되었거나 더 이상 쓸 수 없습니다.',
    );
  });

  it('WS-03 초대 화면에서는 Referer를 보내지 않는다', async () => {
    const meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'strict-origin-when-cross-origin';
    document.head.append(meta);
    api.mockResolvedValueOnce({
      kind: 'email',
      workspace: { id: W, name: '세아상역', slug: 'sae-a', iconUrl: null },
      invitedBy: { userId: 'u', name: '김지은' },
      email: 'a@sae-a.com',
      expiresAt: null,
      alreadyMember: false,
    });
    const { unmount } = show();
    await screen.findByRole('button', { name: '참여하기' });
    expect(meta.content).toBe('no-referrer');
    unmount();
    expect(meta.content).toBe('strict-origin-when-cross-origin');
    meta.remove();
  });
});
