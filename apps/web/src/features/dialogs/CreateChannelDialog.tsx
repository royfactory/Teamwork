import { useQueryClient } from '@tanstack/react-query';
import { normalizeChannelName, type ChannelDto } from '@weave/shared';
import { Button, Dialog, TextField } from '@weave/ui';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { activeUsers, useWorkspaces } from '../../stores/workspace';
import { qk } from '../shell/useWorkspaceData';
import { UserPicker } from './UserPicker';

/**
 * CH-01 채널 만들기: 이름을 입력하는 동안 정규화된 이름을 보여준다.
 * 만든 직후 같은 대화상자에서 "멤버 추가" 단계를 보여준다(건너뛰기 가능). 채널은 이미 열려 있다
 */
export function CreateChannelDialog({
  open,
  onOpenChange,
  wid,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  wid: string;
}) {
  const [name, setName] = useState('');
  const [isPrivate, setPrivate] = useState(false);
  const [purpose, setPurpose] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<ChannelDto | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const normalized = normalizeChannelName(name);
  const ws = useWorkspaces((s) => s.byWs[wid]);

  const addMembers = async () => {
    if (!created) return;
    setBusy(true);
    setError(null);
    try {
      await api('POST', `/workspaces/${wid}/channels/${created.id}/members`, { userIds: picked });
      onOpenChange(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (created && ws)
    return (
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={t('dialog.createChannel.addTitle', { name: created.name ?? '' })}
        description={t('dialog.createChannel.addHint')}
        closeLabel={t('common.close')}
        footer={
          <>
            {error && (
              <p role="alert" className="mr-auto self-center text-xs text-fg-danger">
                {error}
              </p>
            )}
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              {t('dialog.createChannel.skip')}
            </Button>
            <Button onClick={addMembers} loading={busy} disabled={picked.length === 0}>
              {t('dialog.createChannel.add', { count: picked.length })}
            </Button>
          </>
        }
      >
        <UserPicker
          users={activeUsers(ws)}
          selected={picked}
          exclude={[ws.me.userId]}
          label={t('dialog.createChannel.addSearch')}
          onToggle={(id) =>
            setPicked((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
          }
        />
      </Dialog>
    );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const c = await api<ChannelDto>('POST', `/workspaces/${wid}/channels`, {
        name,
        type: isPrivate ? 'private' : 'public',
        ...(purpose ? { purpose } : {}),
      });
      useWorkspaces
        .getState()
        .upsertChannel(wid, { ...c, lastReadSeq: c.lastSeq, lastUnreadSeq: c.lastSeq });
      void qc.invalidateQueries({ queryKey: qk.browse(wid) });
      navigate(`/w/${wid}/c/${c.id}`);
      setCreated(c); // 다음 단계: 멤버 추가
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('dialog.createChannel.title')}
      closeLabel={t('common.close')}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <TextField
          label={t('dialog.createChannel.name')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
          maxLength={100}
          hint={
            normalized.ok
              ? t('dialog.createChannel.nameHint', { name: normalized.name })
              : undefined
          }
          error={error ?? (name.trim() && !normalized.ok ? t('error.CHANNEL_NAME_INVALID') : null)}
        />
        <TextField
          label={t('dialog.createChannel.purpose')}
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          maxLength={250}
        />
        <label className="flex items-center gap-2 text-sm text-fg">
          <input
            type="checkbox"
            checked={isPrivate}
            onChange={(e) => setPrivate(e.target.checked)}
            className="size-4 accent-primary"
          />
          {t('dialog.createChannel.private')}
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={busy} disabled={!normalized.ok}>
            {t('common.create')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
