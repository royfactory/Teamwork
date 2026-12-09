import { LIMITS, type ChannelDto } from '@weave/shared';
import { Button, Dialog } from '@weave/ui';
import { Info } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { activeUsers, useWorkspaces, type WorkspaceState } from '../../stores/workspace';
import { UserPicker } from './UserPicker';

/**
 * CH-07 그룹 DM(또는 1:1 DM)에 사람 추가: 기존 멤버 + 새 멤버로 **새** 그룹 DM을 열고 그리로 이동한다.
 * 기존 대화 기록은 옮겨지지 않는다(안내 문구). 같은 구성의 그룹 DM이 이미 있으면 서버가 그것을 돌려준다
 */
export function AddDmMembersDialog({
  open,
  onOpenChange,
  ws,
  channel,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  ws: WorkspaceState;
  channel: ChannelDto;
}) {
  const me = ws.me.userId;
  const current = (channel.dmUserIds ?? []).filter((id) => id !== me);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const total = current.length + selected.length + 1; // 나 포함
  const tooMany = total > LIMITS.groupDmMaxMembers;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const c = await api<ChannelDto>('POST', `/workspaces/${ws.wid}/conversations/dm`, {
        userIds: [...current, ...selected],
      });
      useWorkspaces
        .getState()
        .upsertChannel(ws.wid, { ...c, lastReadSeq: c.lastSeq, lastUnreadSeq: c.lastSeq });
      onOpenChange(false);
      navigate(`/w/${ws.wid}/c/${c.id}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('dialog.addDm.title')}
      closeLabel={t('common.close')}
      footer={
        <>
          {(error || tooMany) && (
            <p role="alert" className="mr-auto self-center text-xs text-fg-danger">
              {tooMany ? t('dialog.dm.tooMany') : error}
            </p>
          )}
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button onClick={submit} loading={busy} disabled={selected.length === 0 || tooMany}>
            {t('dialog.addDm.submit')}
          </Button>
        </>
      }
    >
      <p className="mb-3 flex gap-2 rounded-md bg-subtle p-3 text-sm text-fg-muted">
        <Info size={16} aria-hidden className="mt-0.5 shrink-0" />
        {t('dialog.addDm.notice')}
      </p>
      <UserPicker
        users={activeUsers(ws)}
        selected={selected}
        exclude={[me, ...current]}
        label={t('dialog.addDm.search')}
        onToggle={(id) =>
          setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
        }
      />
    </Dialog>
  );
}
