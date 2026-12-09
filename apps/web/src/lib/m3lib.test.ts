import type { FileDto, NotificationPayload } from '@weave/shared';
import { gridLayout } from '@weave/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearFileUrlCache,
  getFileUrl,
  cachedUrl,
  urlKey,
  URL_REFRESH_MARGIN_MS,
} from './fileUrls';
import { dndUntil, inDnd, notificationContent, shouldShowNotification } from './notify';
import { applyFilter, completeModifier, filtersOf, modifierAt } from './searchFilters';
import { transition, validateFiles, type Upload } from './upload';

const file = { id: 'f1', status: 'processing' } as FileDto;
const base: Upload = {
  key: 'k',
  name: 'a.png',
  size: 10,
  mime: 'image/png',
  state: 'queued',
  progress: 0,
  file: null,
  error: null,
  previewUrl: null,
};

describe('FILE-01 업로드 상태 머신', () => {
  it('FILE-01 준비 → 업로드(진행률) → 완료', () => {
    let u = transition(base, { type: 'preparing' });
    expect(u.state).toBe('preparing');
    u = transition(u, { type: 'prepared', file });
    expect(u.state).toBe('uploading');
    u = transition(u, { type: 'progress', loaded: 5, total: 10 });
    expect(u.progress).toBe(0.5);
    u = transition(u, { type: 'completed', file: { ...file, status: 'ready' } });
    expect(u).toMatchObject({ state: 'done', progress: 1 });
  });
  it('FILE-01 취소 뒤에는 늦게 온 진행률·완료가 상태를 바꾸지 않는다', () => {
    let u = transition(transition(base, { type: 'prepared', file }), { type: 'cancel' });
    u = transition(u, { type: 'progress', loaded: 9, total: 10 });
    u = transition(u, { type: 'completed', file });
    expect(u.state).toBe('canceled');
    expect(u.progress).toBe(0);
  });
  it('FILE-01 실패는 이유를 남긴다', () => {
    expect(transition(base, { type: 'failed', error: 'FILE_TOO_LARGE' })).toMatchObject({
      state: 'error',
      error: 'FILE_TOO_LARGE',
    });
  });
  it('FILE-01 크기 초과·빈 파일·10개 초과는 보내기 전에 거절한다', () => {
    const mb = 1024 * 1024;
    const r = validateFiles(
      [
        { name: 'big', size: 101 * mb },
        { name: 'ok', size: 1 },
        { name: 'empty', size: 0 },
        { name: 'over', size: 1 },
      ],
      9,
      100,
    );
    expect(r.accepted).toEqual([1]);
    expect(r.rejected.map((x) => [x.name, x.reason])).toEqual([
      ['big', 'tooLarge'],
      ['empty', 'empty'],
      ['over', 'tooMany'],
    ]);
  });
});

describe('FILE-02 이미지 격자', () => {
  it('FILE-02 1장은 비율을 지켜 최대 360', () => {
    expect(gridLayout([{ width: 1440, height: 720 }]).tiles[0]).toMatchObject({
      width: 360,
      height: 180,
    });
    expect(gridLayout([{ width: 100, height: 50 }]).tiles[0]).toMatchObject({
      width: 100,
      height: 50,
    });
  });
  it('FILE-02 2~4장은 2열 격자, 5장 이상은 4칸 + 나머지 수', () => {
    const img = { width: 10, height: 10 };
    expect(gridLayout([img, img, img]).tiles).toHaveLength(3);
    const many = gridLayout(Array(7).fill(img));
    expect(many.tiles).toHaveLength(4);
    expect(many.extra).toBe(3);
    expect(many.columns).toBe(2);
  });
});

describe('FILE-02 서명 URL 캐시', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    clearFileUrlCache();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());
  const reply = (expiresAt: string, ids: string[]) =>
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          urls: ids.map((id) => ({ fileId: id, variant: 'thumb_360', url: `u/${id}`, expiresAt })),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

  it('FILE-02 같은 틱의 요청은 한 번에 묶고, 만료 전에는 다시 요청하지 않는다', async () => {
    reply(new Date(Date.now() + 3_600_000).toISOString(), ['a', 'b']);
    const [a, b] = await Promise.all([
      getFileUrl('w', 'a', 'thumb_360'),
      getFileUrl('w', 'b', 'thumb_360'),
    ]);
    expect([a, b]).toEqual(['u/a', 'u/b']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await getFileUrl('w', 'a', 'thumb_360')).toBe('u/a');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('FILE-02 만료 직전(여유 시간 안)이면 새로 받는다', async () => {
    reply(new Date(Date.now() + URL_REFRESH_MARGIN_MS - 1_000).toISOString(), ['a']);
    await getFileUrl('w', 'a', 'thumb_360');
    expect(cachedUrl(urlKey('a', 'thumb_360'))).toBeNull();
    reply(new Date(Date.now() + 3_600_000).toISOString(), ['a']);
    await getFileUrl('w', 'a', 'thumb_360');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('SRCH-02 필터 ↔ 수식어', () => {
  it('SRCH-02 필터를 바꾸면 검색어의 다른 부분은 그대로 두고 수식어만 바뀐다', () => {
    const q = applyFilter('회의록 from:@kim', { has: ['file'], after: '2026-12-01' });
    expect(q).toBe('회의록 from:@kim after:2026-12-01 has:file');
    expect(filtersOf(q)).toMatchObject({
      terms: ['회의록'],
      from: ['kim'],
      has: ['file'],
      after: '2026-12-01',
    });
  });
  it('SRCH-02 필터를 지우면 수식어도 사라진다', () => {
    expect(applyFilter('a in:#dev on:2026-12-01', { inChannels: [], on: null })).toBe('a');
  });
  it('SRCH-02 자동완성 문맥과 값 채우기 (공백이 있으면 따옴표)', () => {
    const ctx = modifierAt('보고서 in:#de')!;
    expect(ctx).toMatchObject({ kind: 'inChannel', prefix: 'de', start: 4 });
    expect(completeModifier('보고서 in:#de', ctx, 'dev')).toBe('보고서 in:#dev ');
    const f = modifierAt('from:김')!;
    expect(f.kind).toBe('from');
    expect(completeModifier('from:김', f, '김 지은')).toBe('from:@"김 지은" ');
    expect(modifierAt('그냥 단어')).toBeNull();
  });
});

describe('NOTI-04 알림 표시 조건', () => {
  const payload = { channelId: 'c1' };
  it('NOTI-04 권한이 없으면 띄우지 않는다', () => {
    for (const p of ['default', 'denied', 'unsupported'] as const)
      expect(
        shouldShowNotification({
          permission: p,
          payload,
          focusedChannelId: null,
          windowFocused: false,
        }),
      ).toBe(false);
  });
  it('NOTI-04 창에 포커스가 있고 그 대화방을 보고 있으면 띄우지 않는다', () => {
    expect(
      shouldShowNotification({
        permission: 'granted',
        payload,
        focusedChannelId: 'c1',
        windowFocused: true,
      }),
    ).toBe(false);
    expect(
      shouldShowNotification({
        permission: 'granted',
        payload,
        focusedChannelId: 'c1',
        windowFocused: false,
      }),
    ).toBe(true);
    expect(
      shouldShowNotification({
        permission: 'granted',
        payload,
        focusedChannelId: 'c2',
        windowFocused: true,
      }),
    ).toBe(true);
  });
  it('NOTI-04 미리보기 숨기기(body null)면 대체 문구, sound=false면 무음', () => {
    const c = notificationContent(
      { title: 't', body: null, tag: 'x', sound: false } as NotificationPayload,
      '새 메시지',
    );
    expect(c).toEqual({ title: 't', body: '새 메시지', tag: 'x', silent: true });
  });
});

describe('NOTI-05 방해금지 끝 시각', () => {
  const now = new Date('2026-12-08T14:30:00Z'); // 서울 23:30, 뉴욕 09:30
  it('NOTI-05 30분·1시간·2시간', () => {
    expect(dndUntil('30m', 'Asia/Seoul', now)).toBe('2026-12-08T15:00:00.000Z');
    expect(dndUntil('2h', 'Asia/Seoul', now)).toBe('2026-12-08T16:30:00.000Z');
  });
  it('NOTI-05 "내일까지"는 내 시간대의 내일 오전 9시', () => {
    expect(dndUntil('tomorrow', 'Asia/Seoul', now)).toBe('2026-12-09T00:00:00.000Z');
    expect(dndUntil('tomorrow', 'America/New_York', now)).toBe('2026-12-09T14:00:00.000Z');
  });
  it('NOTI-05 직접 지정은 내 시간대의 벽시계 시각', () => {
    expect(dndUntil('custom', 'Asia/Seoul', now, '2026-12-10T18:00')).toBe(
      '2026-12-10T09:00:00.000Z',
    );
    expect(dndUntil('custom', 'Asia/Seoul', now)).toBeNull();
  });
  it('NOTI-05 dndUntil이 지나면 방해금지가 아니다', () => {
    expect(inDnd({ dndUntil: '2026-12-08T15:00:00Z' }, now.getTime())).toBe(true);
    expect(inDnd({ dndUntil: '2026-12-08T14:00:00Z' }, now.getTime())).toBe(false);
    expect(inDnd({ dndUntil: null }, now.getTime())).toBe(false);
  });
});

describe('FILE-01 작성기 업로드 상태', () => {
  it('FILE-01 업로드 중이면 전송을 막고, 끝난 파일만 보낸다', async () => {
    const { uploadSummary } = await import('../stores/uploads');
    const done = { ...base, key: 'a', state: 'done' as const, file };
    expect(uploadSummary([done, { ...base, key: 'b', state: 'uploading' }])).toEqual({
      busy: true,
      files: [file],
    });
    expect(uploadSummary([done, { ...base, key: 'c', state: 'error' }])).toEqual({
      busy: false,
      files: [file],
    });
  });
});

describe('FILE-01 업로드 실행과 취소', () => {
  class FakeXhr {
    static last: FakeXhr | null = null;
    upload: { onprogress: ((e: { loaded: number; total: number }) => void) | null } = {
      onprogress: null,
    };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    status = 0;
    headers: Record<string, string> = {};
    open() {}
    setRequestHeader(k: string, v: string) {
      this.headers[k] = v;
    }
    send() {
      FakeXhr.last = this;
    }
    abort() {
      this.onabort?.();
    }
  }
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('FILE-01 준비 → PUT(서명 헤더·진행률) → 완료 순서로 진행한다', async () => {
    const { runUpload } = await import('./upload');
    fetchMock
      .mockResolvedValueOnce(
        json({
          file,
          upload: {
            method: 'PUT',
            url: 'https://s/x',
            headers: { 'x-amz-meta': '1' },
            expiresAt: '',
          },
        }),
      )
      .mockResolvedValueOnce(json({ ...file, status: 'processing' }));
    const events: string[] = [];
    const p = runUpload(
      'w',
      new File(['abc'], 'a.txt'),
      'a.txt',
      (e) => events.push(e.type),
      new AbortController().signal,
    );
    await vi.waitFor(() => expect(FakeXhr.last).not.toBeNull());
    expect(FakeXhr.last!.headers).toEqual({ 'x-amz-meta': '1' });
    FakeXhr.last!.upload.onprogress!({ loaded: 1, total: 3 });
    FakeXhr.last!.status = 200;
    FakeXhr.last!.onload!();
    await p;
    expect(events).toEqual(['preparing', 'prepared', 'progress', 'completed']);
    expect(String(fetchMock.mock.calls[1]![0])).toContain('/files/f1/complete');
  });
  it('FILE-01 업로드 중 취소하면 canceled가 되고 붙지 않은 파일을 지운다', async () => {
    const { runUpload } = await import('./upload');
    FakeXhr.last = null;
    fetchMock
      .mockResolvedValueOnce(
        json({ file, upload: { method: 'PUT', url: 'https://s/x', headers: {}, expiresAt: '' } }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const ac = new AbortController();
    const events: string[] = [];
    const p = runUpload(
      'w',
      new File(['abc'], 'a.txt'),
      'a.txt',
      (e) => events.push(e.type),
      ac.signal,
    );
    await vi.waitFor(() => expect(FakeXhr.last).not.toBeNull());
    ac.abort();
    await p;
    expect(events.at(-1)).toBe('cancel');
    await vi.waitFor(() =>
      expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: 'DELETE' }),
    );
  });
});

describe('NOTI-04 알림 클릭 주소 (하위 경로)', () => {
  it('NOTI-04 서비스 워커가 보낸 주소에서 기준 경로를 떼어 앱 안 경로로 바꾼다', async () => {
    const { swTargetPath } = await import('../features/notifications/useNotificationsBoot');
    const o = 'https://h.example';
    expect(swTargetPath(`${o}/code/ports/5180/w/1/c/2?m=3`, o, '/code/ports/5180')).toBe(
      '/w/1/c/2?m=3',
    );
    expect(swTargetPath(`${o}/w/1/c/2?m=3`, o, '')).toBe('/w/1/c/2?m=3');
    expect(swTargetPath(`https://evil.example/w/1`, o, '')).toBeNull();
    expect(swTargetPath(`${o}/other/w/1`, o, '/code')).toBeNull();
  });
  it('NOTI-04 스레드 답글 알림은 스레드를 연다', async () => {
    const { notificationPath } = await import('../features/notifications/notifier');
    expect(notificationPath({ wid: 'w', channelId: 'c', messageId: 'm', threadRootId: 'r' })).toBe(
      '/w/w/c/c?thread=r&m=r',
    );
    expect(notificationPath({ wid: 'w', channelId: 'c', messageId: 'm', threadRootId: null })).toBe(
      '/w/w/c/c?m=m',
    );
  });
});

describe('FILE-01 업로드 알림', () => {
  it('FILE-01 거절은 작성기 alert 알림으로 남고, 닫을 수 있다', async () => {
    const { useUploads } = await import('../stores/uploads');
    const big = new File(['x'], 'big.bin');
    Object.defineProperty(big, 'size', { value: 200 * 1024 * 1024 });
    const r = useUploads.getState().add('w', 'c:', [big], 100);
    expect(r).toEqual([{ name: 'big.bin', reason: 'tooLarge' }]);
    expect(useUploads.getState().notices['c:']).toMatchObject({ kind: 'alert' });
    expect(useUploads.getState().notices['c:']!.text).toContain('big.bin');
    useUploads.getState().dismiss('c:');
    expect(useUploads.getState().notices['c:']).toBeUndefined();
  });
});

describe('목록 시각 (검색·Activity·스레드)', () => {
  it('오늘이면 시각만, 아니면 날짜 + 시각', async () => {
    const { whenLabel } = await import('./format');
    const now = new Date('2026-12-09T05:00:00Z');
    expect(whenLabel('2026-12-09T03:00:00Z', 'Asia/Seoul', now)).not.toMatch(/어제|월|일/);
    expect(whenLabel('2026-12-08T03:00:00Z', 'Asia/Seoul', now)).toMatch(/^어제 /);
  });
});

describe('하위 경로 실행: 스토리지·아바타 URL', () => {
  it('BASE_PATH가 있을 때만 스토리지·API 원점을 프록시 경로로 바꾼다', async () => {
    const { viaBasePath } = await import('./basePath');
    const put = 'http://localhost:8333/weave-dev/k?X-Amz-Signature=ab';
    const av = 'http://localhost:4000/api/v1/users/u/avatar/72?exp=1&sig=x';
    expect(viaBasePath(put, '/code/ports/5180')).toBe(
      '/code/ports/5180/s3/weave-dev/k?X-Amz-Signature=ab',
    );
    expect(viaBasePath(av, '/code/ports/5180')).toBe(
      '/code/ports/5180/api/v1/users/u/avatar/72?exp=1&sig=x',
    );
    expect(viaBasePath('https://elsewhere.example/x', '/code/ports/5180')).toBe(
      'https://elsewhere.example/x',
    );
    expect(viaBasePath(put, '')).toBe(put);
  });
});

describe('SRCH-05 최근 검색어', () => {
  it('SRCH-05 방금 한 검색어를 맨 앞에 넣고 같은 검색어는 옮기며 10개를 넘지 않는다', async () => {
    const { pushRecent } = await import('../features/search/SearchBar');
    const list = Array.from({ length: 10 }, (_, i) => ({ query: `q${i}`, searchedAt: '' }));
    const r = pushRecent(list, 'q5');
    expect(r.map((x) => x.query).slice(0, 2)).toEqual(['q5', 'q0']);
    expect(r).toHaveLength(10);
    expect(pushRecent(list, 'new').map((x) => x.query)).toEqual([
      'new',
      ...list.slice(0, 9).map((x) => x.query),
    ]);
  });
});
