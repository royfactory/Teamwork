import { useQueryClient } from '@tanstack/react-query';
import type { AcceptInviteResponse, InvitePreviewDto } from '@weave/shared';
import { Button, Spinner } from '@weave/ui';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { qk } from '../shell/useWorkspaceData';

/** WS-03 /invite/:token — 로그인한 뒤 초대를 확인하고(미리보기) 수락한다. 이미 멤버면 바로 이동 */
export function InviteAcceptPage() {
  const { token } = useParams() as { token: string };
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [preview, setPreview] = useState<InvitePreviewDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 보안: 초대 토큰이 주소에 있으므로 이 화면에서는 Referer를 보내지 않는다 (외부 링크도 두지 않는다)
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="referrer"]');
    const prev = meta?.content;
    if (meta) meta.content = 'no-referrer';
    return () => {
      if (meta && prev) meta.content = prev;
    };
  }, []);

  useEffect(() => {
    api<InvitePreviewDto>('GET', `/invites/${encodeURIComponent(token)}`)
      .then(setPreview)
      .catch((e) => setError(errorText(e)));
  }, [token]);

  const accept = async () => {
    setBusy(true);
    try {
      const r = await api<AcceptInviteResponse>(
        'POST',
        `/invites/${encodeURIComponent(token)}/accept`,
      );
      await qc.invalidateQueries({ queryKey: qk.workspaces });
      navigate(`/w/${r.workspace.id}/c/${r.generalChannelId}`, { replace: true });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-full items-center justify-center bg-subtle p-6">
      <section
        aria-labelledby="invite-title"
        className="w-full max-w-[440px] rounded-xl border border-line bg-canvas p-8 shadow-md"
      >
        <h1 id="invite-title" className="text-2xl font-bold text-fg">
          {t('inviteAccept.title')}
        </h1>
        {error ? (
          <p role="alert" className="mt-4 text-sm text-fg">
            {error}
          </p>
        ) : !preview ? (
          <div className="mt-6">
            <Spinner label={t('common.loading')} />
          </div>
        ) : (
          <>
            <p className="mt-4 text-fg">
              {preview.invitedBy
                ? t('inviteAccept.invitedBy', {
                    name: preview.invitedBy.name,
                    workspace: preview.workspace.name,
                  })
                : t('inviteAccept.invited', { workspace: preview.workspace.name })}
            </p>
            {preview.alreadyMember ? (
              <>
                <p className="mt-2 text-sm text-fg-muted">{t('inviteAccept.alreadyMember')}</p>
                <Button
                  className="mt-6 w-full"
                  onClick={() => navigate(`/w/${preview.workspace.id}`, { replace: true })}
                >
                  {t('inviteAccept.open')}
                </Button>
              </>
            ) : (
              <Button className="mt-6 w-full" loading={busy} onClick={() => void accept()}>
                {t('inviteAccept.accept')}
              </Button>
            )}
          </>
        )}
      </section>
    </main>
  );
}
