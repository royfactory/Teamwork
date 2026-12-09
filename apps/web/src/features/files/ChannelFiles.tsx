import { useInfiniteQuery } from '@tanstack/react-query';
import { LIMITS, type ListFilesResponse } from '@weave/shared';
import { Button, Spinner } from '@weave/ui';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { FileRow } from './FileRow';

/** FILE-03 채널 정보 "파일" 탭: 최신순 30개씩, 누르면 원본 메시지로 이동 */
export function ChannelFiles({
  wid,
  channelId,
  onNavigate,
}: {
  wid: string;
  channelId: string;
  onNavigate: () => void;
}) {
  const q = useInfiniteQuery({
    queryKey: ['channel-files', wid, channelId],
    queryFn: ({ pageParam }) =>
      api<ListFilesResponse>(
        'GET',
        `/workspaces/${wid}/channels/${channelId}/files?limit=${LIMITS.channelFilesPageSize}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    initialPageParam: '' as string,
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  if (q.isPending) return <Spinner label={t('common.loading')} />;
  if (q.isError)
    return (
      <div role="alert" className="flex items-center gap-2 text-sm text-fg-danger">
        {errorText(q.error)}
        <Button size="sm" variant="secondary" onClick={() => void q.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    );
  const files = q.data.pages.flatMap((p) => p.files);
  if (!files.length)
    return <p className="py-6 text-center text-sm text-fg-muted">{t('file.none')}</p>;
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-2">
        {files.map((f) => (
          <li key={f.id}>
            <FileRow wid={wid} file={f} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
      {q.hasNextPage && (
        <Button
          variant="secondary"
          size="sm"
          className="self-center"
          loading={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          {t('search.more')}
        </Button>
      )}
    </div>
  );
}
