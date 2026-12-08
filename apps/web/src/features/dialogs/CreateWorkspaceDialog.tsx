import { useQueryClient } from '@tanstack/react-query';
import { WORKSPACE_SLUG, type CreateWorkspaceResponse } from '@weave/shared';
import { Button, Dialog, TextField } from '@weave/ui';
import { lazy, Suspense, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { qk } from '../shell/useWorkspaceData';

const InviteBody = lazy(() =>
  import('../invites/InviteDialog').then((m) => ({ default: m.InviteBody })),
);

/** WS-01 워크스페이스 만들기 */
export function CreateWorkspaceDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const slugOk = WORKSPACE_SLUG.test(slug);
  // WS-01 만든 뒤 "팀원 초대" 단계 (건너뛰기 가능)
  const [created, setCreated] = useState<CreateWorkspaceResponse | null>(null);
  const finish = () => {
    if (!created) return;
    onOpenChange(false);
    navigate(`/w/${created.workspace.id}/c/${created.generalChannel.id}`);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<CreateWorkspaceResponse>('POST', '/workspaces', { name, slug });
      await qc.invalidateQueries({ queryKey: qk.workspaces });
      setCreated(r);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  if (created)
    return (
      <Dialog
        open={open}
        onOpenChange={(o) => (o ? onOpenChange(o) : finish())}
        title={t('invite.title')}
        description={t('invite.afterCreate')}
        closeLabel={t('common.close')}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={finish}>
              {t('invite.skip')}
            </Button>
            <Button onClick={finish}>{t('invite.done')}</Button>
          </>
        }
      >
        <Suspense fallback={null}>
          <InviteBody wid={created.workspace.id} />
        </Suspense>
      </Dialog>
    );
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('dialog.workspace.title')}
      closeLabel={t('common.close')}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <TextField
          label={t('dialog.workspace.name')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={50}
          autoFocus
        />
        <TextField
          label={t('dialog.workspace.slug')}
          value={slug}
          onChange={(e) => setSlug(e.target.value.toLowerCase())}
          hint={t('dialog.workspace.slugHint')}
          error={error ?? (slug && !slugOk ? t('dialog.workspace.slugHint') : null)}
        />
        <div className="flex justify-end">
          <Button type="submit" loading={busy} disabled={!name.trim() || !slugOk}>
            {t('common.create')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
