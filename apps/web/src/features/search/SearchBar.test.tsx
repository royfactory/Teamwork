import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { RecentSearchesResponse } from '@weave/shared';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Client from '../../api/client';

const api = vi.fn();
vi.mock('../../api/client', async (orig) => ({
  ...(await orig<typeof Client>()),
  api: (...a: unknown[]) => api(...a),
}));
const { SearchBar } = await import('./SearchBar');

const W = '0190f0b6-0000-7000-8000-00000000000a';
const key = ['search-recent', W];
const recent = (...q: string[]): RecentSearchesResponse => ({
  queries: q.map((query) => ({ query, searchedAt: '2026-12-09T00:00:00.000Z' })),
});

function show() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <SearchBar wid={W} shortcut="Control+F" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return qc;
}
const submit = (q: string) => {
  const box = screen.getByRole('combobox', { name: '검색' });
  fireEvent.change(box, { target: { value: q } });
  fireEvent.keyDown(box, { key: 'Enter' });
};

beforeEach(() => {
  api.mockReset();
});

describe('SRCH-05 최근 검색어 캐시', () => {
  it('SRCH-05 최근 검색어를 아직 받지 않았어도 방금 한 검색어로 목록을 시작한다', async () => {
    api.mockReturnValue(new Promise(() => {})); // 열면 요청하지만 응답이 없다
    const qc = show();
    submit('알파');
    await waitFor(() =>
      expect(qc.getQueryData<RecentSearchesResponse>(key)?.queries.map((x) => x.query)).toEqual([
        '알파',
      ]),
    );
  });

  it('SRCH-05 검색 전에 시작한 요청의 늦은 응답이 방금 넣은 검색어를 덮어쓰지 않는다', async () => {
    let resolve!: (r: RecentSearchesResponse) => void;
    api.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const qc = show();
    fireEvent.focus(screen.getByRole('combobox', { name: '검색' })); // 열림 → 요청 시작
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
    submit('베타');
    resolve(recent('알파')); // 베타를 남기기 전의 서버 목록
    await waitFor(() =>
      expect(qc.getQueryData<RecentSearchesResponse>(key)?.queries[0]?.query).toBe('베타'),
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(qc.getQueryData<RecentSearchesResponse>(key)?.queries[0]?.query).toBe('베타');
  });

  it('SRCH-05 받은 목록이 있으면 맨 앞에 넣는다', async () => {
    api.mockResolvedValue(recent('알파'));
    const qc = show();
    fireEvent.focus(screen.getByRole('combobox', { name: '검색' }));
    await waitFor(() => expect(qc.getQueryData(key)).toBeDefined());
    submit('베타');
    await waitFor(() =>
      expect(qc.getQueryData<RecentSearchesResponse>(key)?.queries.map((x) => x.query)).toEqual([
        '베타',
        '알파',
      ]),
    );
  });
});
