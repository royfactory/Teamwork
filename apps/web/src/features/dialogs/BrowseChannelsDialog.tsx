import { useQuery } from '@tanstack/react-query';
import type { BrowseChannelDto, ChannelBrowserQuery, ChannelDto } from '@weave/shared';
import { Button, Dialog, Select, Spinner, TextField } from '@weave/ui';
import { Hash, Lock } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { useWorkspaces } from '../../stores/workspace';
import { qk } from '../shell/useWorkspaceData';

type Sort = NonNullable<ChannelBrowserQuery['sort']>;
const SORTS: Sort[] = ['name', 'members', 'recent'];
const SORT_LABEL = {
  name: 'dialog.browse.sortName',
  members: 'dialog.browse.sortMembers',
  recent: 'dialog.browse.sortRecent',
} as const;

/** CH-03 채널 브라우저: 검색, 정렬(이름순·멤버 수순·최근 생성순, 서버 정렬), 미리보기(열기), 참여 */
export function BrowseChannelsDialog({
  open,
  onOpenChange,
  wid,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  wid: string;
}) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('name');
  const navigate = useNavigate();
  const list = useQuery({
    queryKey: qk.browse(wid, sort),
    queryFn: () => api<BrowseChannelDto[]>('GET', `/workspaces/${wid}/channels?sort=${sort}`),
    enabled: open,
    placeholderData: (prev) => prev,
  });
  const filtered = (list.data ?? []).filter(
    (c) => !q.trim() || (c.name ?? '').includes(q.trim().toLowerCase()),
  );
  const open_ = (id: string) => {
    onOpenChange(false);
    navigate(`/w/${wid}/c/${id}`);
  };
  const [joinError, setJoinError] = useState<string | null>(null);
  const join = async (c: BrowseChannelDto) => {
    setJoinError(null);
    let joined: ChannelDto;
    try {
      joined = await api<ChannelDto>('POST', `/workspaces/${wid}/channels/${c.id}/join`);
    } catch (e) {
      setJoinError(errorText(e));
      return;
    }
    useWorkspaces.getState().upsertChannel(wid, {
      ...joined,
      lastReadSeq: joined.lastSeq,
      lastUnreadSeq: joined.lastSeq,
    });
    void list.refetch();
    open_(c.id);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('dialog.browse.title')}
      closeLabel={t('common.close')}
      size="md"
    >
      <div className="flex items-end gap-2">
        <TextField
          className="min-w-0 flex-1"
          label={t('dialog.browse.search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoFocus
        />
        <Select
          label={t('dialog.browse.sort')}
          value={sort}
          onChange={(e) => setSort(e.target.value as Sort)}
          options={SORTS.map((s) => ({ value: s, label: t(SORT_LABEL[s]) }))}
        />
      </div>
      {joinError && (
        <p role="alert" className="mt-3 rounded-md bg-highlight px-3 py-2 text-sm text-fg">
          {joinError}
        </p>
      )}
      {list.isError ? (
        <div role="alert" className="py-6 text-center text-sm text-fg-muted">
          <p>{t('dialog.browse.error')}</p>
          <Button
            className="mt-2"
            size="sm"
            variant="secondary"
            onClick={() => void list.refetch()}
          >
            {t('common.retry')}
          </Button>
        </div>
      ) : list.isLoading ? (
        <div className="py-6 text-center">
          <Spinner label={t('common.loading')} />
        </div>
      ) : filtered.length === 0 ? (
        <p className="py-6 text-center text-sm text-fg-muted">{t('dialog.browse.empty')}</p>
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {filtered.map((c) => (
            <li key={c.id} className="flex items-center gap-3 py-2">
              <span className="text-fg-muted">
                {c.type === 'private' ? <Lock size={14} /> : <Hash size={14} />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-fg">{c.name}</p>
                <p className="truncate text-xs text-fg-muted">
                  {t('dialog.browse.members', { count: c.memberCount })}
                  {c.purpose ? ` · ${c.purpose}` : ''}
                  {c.joined ? ` · ${t('dialog.browse.joined')}` : ''}
                </p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => open_(c.id)}>
                {t('dialog.browse.open')}
              </Button>
              {!c.joined && (
                <Button size="sm" onClick={() => void join(c)}>
                  {t('channel.join')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
