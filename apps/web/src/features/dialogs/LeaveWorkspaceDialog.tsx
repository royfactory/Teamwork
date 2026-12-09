import { useQueryClient } from '@tanstack/react-query';
import { Button, Dialog } from '@weave/ui';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../api/client';
import { errorText, t } from '../../i18n';
import { useWorkspaces } from '../../stores/workspace';
import { exitWorkspace } from '../shell/useWorkspaceExit';

/**
 * WS-06 워크스페이스 나가기 (UX-03 확인). 소유자는 409 OWNER_MUST_TRANSFER → 소유권 이전 안내.
 * 나가면 남은 메시지·파일은 그대로 남고, 다시 들어오려면 초대가 필요하다
 */
export function LeaveWorkspaceDialog({
  open,
  onOpenChange,
  wid,
  workspaceName,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  wid: string;
  workspaceName: string;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const role = useWorkspaces((s) => s.byWs[wid]?.me.role);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ ownerMustTransfer: boolean; text: string } | null>(null);

  const leave = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('POST', `/workspaces/${wid}/leave`);
      onOpenChange(false);
      exitWorkspace(qc, navigate, wid, wid, 'left');
    } catch (e) {
      const owner = e instanceof ApiError && e.code === 'OWNER_MUST_TRANSFER';
      setError({
        ownerMustTransfer: owner,
        text: owner ? t('leave.ownerMustTransfer') : errorText(e),
      });
    } finally {
      setBusy(false);
    }
  };

  const isOwner = role === 'owner';
  const goTransfer = () => {
    onOpenChange(false);
    navigate(`/w/${wid}/admin?tab=members`);
  };
  const ownerGuide = (
    <Button size="sm" variant="secondary" onClick={goTransfer}>
      {t('leave.goTransfer')}
    </Button>
  );

  // M4 소유자는 처음부터 이전 안내만 보여준다(나가기 버튼 없음). 서버도 409 OWNER_MUST_TRANSFER로 막는다
  if (isOwner)
    return (
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={t('leave.title', { name: workspaceName })}
        description={t('leave.ownerMustTransfer')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            {ownerGuide}
          </>
        }
      >
        {null}
      </Dialog>
    );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('leave.title', { name: workspaceName })}
      description={t('leave.body')}
      closeLabel={t('common.close')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void leave()}>
            {t('leave.confirm')}
          </Button>
        </>
      }
    >
      <div role="alert">
        {error && (
          <div className="rounded-md border border-danger px-3 py-2 text-sm text-fg">
            <p className="text-fg-danger">{error.text}</p>
            {/* 그사이 소유자가 된 경우(소유권 이전을 받음) */}
            {error.ownerMustTransfer && <div className="mt-2">{ownerGuide}</div>}
          </div>
        )}
      </div>
    </Dialog>
  );
}
