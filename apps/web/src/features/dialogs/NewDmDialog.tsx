import { LIMITS, type ChannelDto } from '@weave/shared';
import { Button, Dialog } from '@weave/ui';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { activeUsers, useWorkspaces, type WorkspaceState } from '../../stores/workspace';
import { UserPicker } from './UserPicker';

/** CH-06/07 새 메시지: 1명 → DM, 2~8명 → 그룹 DM, 아무도 안 고르면 나에게 보내기 */
export function NewDmDialog({
  open,
  onOpenChange,
  ws,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  ws: WorkspaceState;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const tooMany = selected.length > LIMITS.groupDmMaxMembers - 1;
  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const start = async () => {
    try {
      const c = await api<ChannelDto>('POST', `/workspaces/${ws.wid}/conversations/dm`, {
        userIds: selected,
      });
      useWorkspaces
        .getState()
        .upsertChannel(ws.wid, { ...c, lastReadSeq: c.lastSeq, lastUnreadSeq: c.lastSeq });
      onOpenChange(false);
      setSelected([]);
      navigate(`/w/${ws.wid}/c/${c.id}`);
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('dialog.dm.title')}
      description={t('dialog.dm.hint')}
      closeLabel={t('common.close')}
      footer={
        <>
          {(error || tooMany) && (
            <p className="mr-auto self-center text-xs text-fg-danger">
              {tooMany ? t('dialog.dm.tooMany') : error}
            </p>
          )}
          <Button onClick={start} disabled={tooMany}>
            {t('dialog.dm.open')}
          </Button>
        </>
      }
    >
      <UserPicker
        users={activeUsers(ws)}
        selected={selected}
        onToggle={toggle}
        label={t('dialog.dm.search')}
        exclude={[ws.me.userId]}
      />
    </Dialog>
  );
}
