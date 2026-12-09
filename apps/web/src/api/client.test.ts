import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiError } from './client';
import { api, setSession } from './client';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const session = (token: string) => ({
  accessToken: token,
  accessTokenExpiresAt: new Date().toISOString(),
  user: {
    id: '0190f0b6-0000-7000-8000-000000000001',
    email: 'a@b.c',
    name: 'A',
    displayName: null,
    title: null,
    timezone: 'Asia/Seoul',
    avatarUrl: null,
    statusEmoji: null,
    statusText: null,
    locale: 'ko' as const,
  },
});

afterEach(() => {
  vi.unstubAllGlobals();
  setSession(null);
});

describe('API 클라이언트', () => {
  it('AUTH-02 401을 받으면 토큰을 갱신하고 한 번 다시 시도한다', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push(
          `${init.method} ${url} ${(init.headers as Record<string, string>)?.authorization ?? ''}`,
        );
        if (url.endsWith('/auth/refresh')) return json(200, session('new-token'));
        return (init.headers as Record<string, string>).authorization === 'Bearer new-token'
          ? json(200, { ok: true })
          : json(401, { error: { code: 'UNAUTHENTICATED', message: '' } });
      }),
    );
    setSession(session('old-token'));
    await expect(api('GET', '/me')).resolves.toEqual({ ok: true });
    expect(calls).toEqual([
      'GET /api/v1/me Bearer old-token',
      'POST /api/v1/auth/refresh ',
      'GET /api/v1/me Bearer new-token',
    ]);
  });

  it('동시에 여러 요청이 401을 받아도 갱신 요청은 한 번만 보낸다', async () => {
    let refreshes = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/auth/refresh')) {
          refreshes++;
          await new Promise((r) => setTimeout(r, 10));
          return json(200, session('t2'));
        }
        return (init.headers as Record<string, string>).authorization === 'Bearer t2'
          ? json(200, {})
          : json(401, { error: { code: 'UNAUTHENTICATED', message: '' } });
      }),
    );
    setSession(session('t1'));
    await Promise.all([api('GET', '/a'), api('GET', '/b'), api('GET', '/c')]);
    expect(refreshes).toBe(1);
  });

  it('서버 오류는 code와 message를 가진 ApiError로, 연결 실패는 isNetwork로 알린다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json(409, { error: { code: 'CHANNEL_NAME_TAKEN', message: '이미 있는 채널 이름입니다' } }),
      ),
    );
    await expect(api('POST', '/x', {})).rejects.toMatchObject({
      status: 409,
      code: 'CHANNEL_NAME_TAKEN',
      message: '이미 있는 채널 이름입니다',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const err = (await api('GET', '/x').catch((e: unknown) => e)) as ApiError;
    expect(err.isNetwork).toBe(true);
  });
});
