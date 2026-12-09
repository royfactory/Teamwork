import { useQueryClient } from '@tanstack/react-query';
import type { AdminMemberDto, TransferOwnershipBody, WorkspaceDetailDto } from '@weave/shared';
import { Button, Dialog, TextField } from '@weave/ui';
import { useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../../api/client';
import { errorText, t } from '../../i18n';
import { useWorkspaces } from '../../stores/workspace';
import { patchMember } from './memberCache';

/**
 * ADM-01 소유권 이전: 비밀번호를 다시 확인한다. 틀리면 403 PASSWORD_CONFIRMATION_FAILED — 로그아웃이 아니므로
 * 같은 양식에 오류를 보여주고 다시 입력하게 한다. 성공하면 대상이 소유자, 나는 관리자가 된다
 */
export function TransferOwnershipDialog({
  wid,
  target,
  onClose,
  onDone,
  onCloseAutoFocus,
}: {
  wid: string;
  target: AdminMemberDto;
  onClose: () => void;
  onDone: (notice: string) => void;
  /** 닫힌 뒤 포커스를 돌려줄 곳 (메뉴 항목에서 열었으면 그 줄의 메뉴 버튼) */
  onCloseAutoFocus?: (e: Event) => void;
}) {
  const qc = useQueryClient();
  const [password, setPassword] = useState('');
  const [fieldError, setFieldErrorText] = useState<string | null>(null);
  /** 같은 오류가 다시 나도 읽히게 낭독 줄을 새로 그린다 */
  const [attempt, setAttempt] = useState(0);
  const setFieldError = (text: string | null) => {
    setFieldErrorText(text);
    if (text) setAttempt((n) => n + 1);
  };
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const name = target.user.displayName ?? target.user.name;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password) {
      setFieldError(t('transfer.passwordRequired'));
      input.current?.focus();
      return;
    }
    setBusy(true);
    setFieldError(null);
    setError(null);
    try {
      const body: TransferOwnershipBody = { userId: target.user.id, password };
      const r = await api<WorkspaceDetailDto>(
        'POST',
        `/workspaces/${wid}/transfer-ownership`,
        body,
      );
      const s = useWorkspaces.getState();
      const me = s.byWs[wid]?.me.userId;
      s.setWorkspace(wid, r);
      s.setMyRole(wid, r.role);
      patchMember(qc, wid, target.user.id, (m) => ({ ...m, role: 'owner' }));
      if (me) patchMember(qc, wid, me, (m) => ({ ...m, role: r.role }));
      onDone(t('transfer.done', { name }));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PASSWORD_CONFIRMATION_FAILED')
        setFieldError(t('error.PASSWORD_CONFIRMATION_FAILED'));
      else if (err instanceof ApiError && err.code === 'RATE_LIMITED')
        setFieldError(t('transfer.rateLimited'));
      else setError(errorText(err));
      setPassword('');
      // 오류를 aria-describedby로 읽도록 입력란으로 돌아간다
      setTimeout(() => input.current?.focus(), 0);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
      title={t('transfer.title')}
      description={t('transfer.body', { name })}
      closeLabel={t('common.close')}
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {/* 입력란 오류도 여기서 한 번 읽는다: Enter로 제출하면 포커스가 움직이지 않아 aria-describedby만으로는 낭독되지 않는다 */}
        <div role="alert" className="sr-only">
          {fieldError && <p key={attempt}>{fieldError}</p>}
        </div>
        <div role="alert">
          {error && (
            <p className="rounded-md border border-danger px-3 py-2 text-sm text-fg-danger">
              {error}
            </p>
          )}
        </div>
        <TextField
          ref={input}
          label={t('transfer.password')}
          type="password"
          autoComplete="current-password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fieldError}
          hint={t('transfer.passwordHint')}
          maxLength={200}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="danger" loading={busy}>
            {t('transfer.submit')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
