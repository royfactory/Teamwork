import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { BootstrapResponse, MeDto } from '@weave/shared';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Client from '../../api/client';
import { useSession } from '../../stores/session';
import { reduceEvent, useWorkspaces } from '../../stores/workspace';

const api = vi.fn();
vi.mock('../../api/client', async (orig) => ({
  ...(await orig<typeof Client>()),
  api: (...a: unknown[]) => api(...a),
}));
const { SettingsDialog } = await import('./SettingsDialog');

const ME = '0190f0b6-0000-7000-8000-000000000001';
const W = '0190f0b6-0000-7000-8000-00000000000a';
const me = (locale: MeDto['locale']): MeDto => ({
  id: ME,
  email: 'a@sae-a.test',
  name: '나',
  displayName: null,
  title: null,
  timezone: 'Asia/Seoul',
  avatarUrl: null,
  statusEmoji: null,
  statusText: null,
  locale,
});

beforeEach(() => {
  api.mockReset();
  useSession.setState({ status: 'authed', me: me('ko') });
});

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsDialog open onOpenChange={() => {}} wid={W} workspaceName="세아" />
    </QueryClientProvider>,
  );

describe('UX-07 설정 > 언어는 서버에 저장한다', () => {
  it('UX-07 "브라우저 설정 따르기"는 PATCH /me { locale: null }, 응답을 세션에 넣는다', async () => {
    api.mockResolvedValue(me(null));
    show();
    await userEvent.click(screen.getByRole('tab', { name: '일반' }));
    const select = screen.getByRole('combobox', { name: '언어' });
    expect(select).toHaveValue('ko');
    const save = screen.getByRole('button', { name: '저장' });
    expect(save).toBeDisabled();
    fireEvent.change(select, { target: { value: 'auto' } });
    await userEvent.click(save);
    expect(api).toHaveBeenCalledWith('PATCH', '/me', { locale: null });
    await waitFor(() => expect(useSession.getState().me?.locale).toBeNull());
  });

  it('UX-07 English는 locale: "en", 실패하면 이유를 보여준다', async () => {
    api.mockRejectedValue(Object.assign(new Error('x'), { code: 'RATE_LIMITED' }));
    show();
    await userEvent.click(screen.getByRole('tab', { name: '일반' }));
    fireEvent.change(screen.getByRole('combobox', { name: '언어' }), { target: { value: 'en' } });
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(api).toHaveBeenCalledWith('PATCH', '/me', { locale: 'en' });
    expect(await screen.findByRole('alert')).toHaveTextContent('요청이 너무 많습니다');
    expect(useSession.getState().me?.locale).toBe('ko');
  });
});

describe('UX-07 me.updated', () => {
  it('UX-07 워크스페이스 상태는 바꾸지 않는다 (여러 번 받아도 같다)', () => {
    const boot: BootstrapResponse = {
      workspace: {
        id: W,
        name: '세아',
        slug: 'sae-a',
        iconUrl: null,
        role: 'member',
        ownerId: ME,
        settings: {
          whoCanInvite: 'members',
          whoCanCreateChannels: 'members',
          maxFileSizeMb: 100,
          defaultChannelIds: [],
        },
      },
      me: { userId: ME, role: 'member' },
      channels: [],
      users: [me('ko')],
      eventSeq: 1,
    };
    useWorkspaces.getState().load(boot);
    const w = useWorkspaces.getState().byWs[W]!;
    const e = { wid: W, seq: 2, type: 'me.updated' as const, data: { locale: 'en' as const } };
    expect(reduceEvent(reduceEvent(w, e), e)).toBe(w);
  });
});
