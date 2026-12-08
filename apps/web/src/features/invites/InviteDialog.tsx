import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateEmailInvitesResponse,
  CreateInviteLinkBody,
  InviteLinkDto,
} from '@weave/shared';
import { Button, Dialog, Select, Spinner, TextField } from '@weave/ui';
import { ApiError } from '../../api/client';
import { Copy, Trash2 } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { fullLabel } from '../../lib/format';
import { useSession } from '../../stores/session';
import { inviteUrl, parseEmails, tooManyEmails } from './invite';

type Expiry = CreateInviteLinkBody['expiresIn'];
const EXPIRIES: Expiry[] = ['1d', '7d', '30d', 'never'];
type Notice = { ok: boolean; text: string } | null;

/** WS-03 팀원 초대: 이메일 여러 개 + 초대 링크(만료·최대 사용 횟수·폐기·복사) */
export function InviteBody({ wid }: { wid: string }) {
  const tz = useSession((s) => s.me?.timezone) ?? 'Asia/Seoul';
  const qc = useQueryClient();
  const key = ['invite-links', wid];
  const links = useQuery({
    queryKey: key,
    queryFn: () => api<InviteLinkDto[]>('GET', `/workspaces/${wid}/invite-links`),
  });
  const [emails, setEmails] = useState('');
  const [expiry, setExpiry] = useState<Expiry>('7d');
  const [maxUses, setMaxUses] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const areaId = useId();
  const parsed = parseEmails(emails);

  const sendEmails = async (e: FormEvent) => {
    e.preventDefault();
    if (parsed.invalid.length)
      return setNotice({
        ok: false,
        text: t('invite.invalid', { list: parsed.invalid.join(', ') }),
      });
    if (tooManyEmails(parsed.valid.length))
      return setNotice({ ok: false, text: t('invite.tooMany') });
    setBusy('emails');
    try {
      const r = await api<CreateEmailInvitesResponse>('POST', `/workspaces/${wid}/invites`, {
        emails: parsed.valid,
      });
      // 같은 주소로 10분 안에 다시 초대하면 서버는 같은 응답을 주고 메일을 다시 보내지 않는다 → "보냈다"고 단정하지 않는다
      const parts = [t('invite.sent', { count: r.invites.length }), t('invite.resendNote')];
      if (r.skipped.length) parts.push(t('invite.skipped', { count: r.skipped.length }));
      setNotice({ ok: true, text: parts.join(' ') });
      setEmails('');
    } catch (err) {
      const emails =
        (err instanceof ApiError && err.code === 'INVITE_EMAIL_DOMAIN_NOT_ALLOWED'
          ? (err.details?.emails as string[] | undefined)
          : undefined) ?? [];
      setNotice({
        ok: false,
        text: emails.length
          ? t('invite.domainNotAllowed', { list: emails.join(', ') })
          : errorText(err),
      });
    } finally {
      setBusy(null);
    }
  };
  const createLink = async () => {
    setBusy('link');
    try {
      const n = maxUses.trim() ? Number(maxUses) : null;
      await api<InviteLinkDto>('POST', `/workspaces/${wid}/invite-links`, {
        expiresIn: expiry,
        maxUses: n && Number.isInteger(n) && n > 0 ? n : null,
      } satisfies CreateInviteLinkBody);
      await qc.invalidateQueries({ queryKey: key });
    } catch (err) {
      setNotice({ ok: false, text: errorText(err) });
    } finally {
      setBusy(null);
    }
  };
  // 폐기는 되돌릴 수 없고 이미 공유한 링크가 끊긴다 → 확인 대화상자 (UX-03)
  const [revoking, setRevoking] = useState<InviteLinkDto | null>(null);
  const revoke = async (l: InviteLinkDto) => {
    try {
      await api('DELETE', `/workspaces/${wid}/invite-links/${l.id}`);
      setNotice({ ok: true, text: t('invite.revoked') });
      await qc.invalidateQueries({ queryKey: key });
    } catch (err) {
      setNotice({ ok: false, text: errorText(err) });
    }
  };
  const copy = async (l: InviteLinkDto) => {
    try {
      if (!navigator.clipboard) throw new Error('no clipboard');
      await navigator.clipboard.writeText(inviteUrl(l.token));
      setNotice({ ok: true, text: t('invite.copied') });
    } catch {
      setNotice({ ok: false, text: t('invite.copyFailed') });
    }
  };
  const suffix = (l: InviteLinkDto) => l.token.slice(-6);

  return (
    <div className="flex flex-col gap-5">
      {notice && (
        <p
          role={notice.ok ? 'status' : 'alert'}
          className={`rounded-md px-3 py-2 text-sm text-fg ${notice.ok ? 'bg-mention' : 'bg-highlight'}`}
        >
          {notice.text}
        </p>
      )}
      <form onSubmit={sendEmails} className="flex flex-col gap-2">
        <label htmlFor={areaId} className="text-sm font-semibold text-fg">
          {t('invite.emails')}
        </label>
        <textarea
          id={areaId}
          value={emails}
          onChange={(e) => setEmails(e.target.value)}
          rows={3}
          aria-describedby={`${areaId}-hint`}
          className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-fg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
          placeholder="name@sae-a.com"
        />
        <p id={`${areaId}-hint`} className="text-xs text-fg-subtle">
          {t('invite.emailsHint')}
        </p>
        <div className="flex justify-end">
          <Button type="submit" loading={busy === 'emails'} disabled={parsed.valid.length === 0}>
            {t('invite.send')}
          </Button>
        </div>
      </form>
      <section
        aria-labelledby={`${areaId}-links`}
        className="flex flex-col gap-2 border-t border-line pt-4"
      >
        <h3 id={`${areaId}-links`} className="text-sm font-bold text-fg">
          {t('invite.links')}
        </h3>
        <div className="flex flex-wrap items-end gap-2">
          <Select
            label={t('invite.expiry')}
            value={expiry}
            onChange={(e) => setExpiry(e.target.value as Expiry)}
            options={EXPIRIES.map((x) => ({ value: x, label: t(`invite.expiry.${x}`) }))}
          />
          <TextField
            className="w-40"
            label={t('invite.maxUses')}
            hint={t('invite.maxUsesHint')}
            inputMode="numeric"
            value={maxUses}
            onChange={(e) => setMaxUses(e.target.value.replace(/\D/g, ''))}
          />
          <Button
            className="mb-5"
            variant="secondary"
            loading={busy === 'link'}
            onClick={() => void createLink()}
          >
            {t('invite.create')}
          </Button>
        </div>
        {links.isLoading ? (
          <Spinner label={t('common.loading')} />
        ) : (links.data ?? []).length === 0 ? (
          <p className="text-sm text-fg-muted">{t('invite.noLinks')}</p>
        ) : (
          <ul
            aria-labelledby={`${areaId}-links`}
            className="divide-y divide-line rounded-lg border border-line"
          >
            {links.data!.map((l) => (
              <li key={l.id} className="flex items-center gap-2 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-xs text-fg">{inviteUrl(l.token)}</p>
                  <p className="text-xs text-fg-subtle">
                    {l.expiresAt
                      ? t('invite.expiresAt', { time: fullLabel(l.expiresAt, tz) })
                      : t('invite.noExpiry')}{' '}
                    ·{' '}
                    {l.maxUses
                      ? t('invite.uses', { used: l.useCount, max: l.maxUses })
                      : t('invite.usesUnlimited', { used: l.useCount })}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={t('invite.copyLabel', { suffix: suffix(l) })}
                  onClick={() => void copy(l)}
                >
                  <Copy size={14} aria-hidden /> {t('invite.copy')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t('invite.revokeLabel', { suffix: suffix(l) })}
                  onClick={() => setRevoking(l)}
                >
                  <Trash2 size={14} aria-hidden /> {t('invite.revoke')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Dialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={t('invite.revokeTitle')}
        description={t('invite.revokeBody')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRevoking(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                const l = revoking;
                setRevoking(null);
                if (l) void revoke(l);
              }}
            >
              {t('invite.revoke')}
            </Button>
          </>
        }
      >
        {revoking && (
          <p className="break-all font-mono text-xs text-fg-muted">{inviteUrl(revoking.token)}</p>
        )}
      </Dialog>
    </div>
  );
}

export function InviteDialog({
  open,
  onOpenChange,
  wid,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  wid: string;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('invite.title')}
      closeLabel={t('common.close')}
      size="md"
    >
      <InviteBody wid={wid} />
    </Dialog>
  );
}
