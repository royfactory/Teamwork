import { IMAGE_MIME_TYPES, LIMITS, type MeDto, type PrepareAvatarResponse } from '@weave/shared';
import { Avatar, Button, Dialog } from '@weave/ui';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { avatarSrc } from '../../lib/avatar';
import { putWithProgress } from '../../lib/upload';
import { useSession } from '../../stores/session';

/**
 * AUTH-06 아바타: 고르면 바로 미리보기 → 올리기(POST /me/avatar → PUT → complete).
 * 서버가 정사각형으로 잘라 32/72/192를 만든 뒤 user.updated로 새 URL을 보낸다. 그때까지 미리보기를 보여준다
 */
export function AvatarEditor({ me }: { me: MeDto }) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  // 새 URL이 오면 미리보기를 내린다
  const serverUrl = avatarSrc(me, 192);
  useEffect(() => setPreview(null), [serverUrl]);

  const upload = async (file: File) => {
    setMsg(null);
    if (!(IMAGE_MIME_TYPES as readonly string[]).includes(file.type))
      return setMsg({ ok: false, text: t('avatar.badType') });
    if (file.size > LIMITS.avatarMaxSizeMb * 1024 * 1024)
      return setMsg({ ok: false, text: t('avatar.tooLarge', { max: LIMITS.avatarMaxSizeMb }) });
    setPreview(URL.createObjectURL(file));
    setProgress(0);
    try {
      const prep = await api<PrepareAvatarResponse>('POST', '/me/avatar', {
        size: file.size,
        mime: file.type,
      });
      abort.current = new AbortController();
      await putWithProgress(
        prep.upload,
        file,
        (l, total) => setProgress(total ? l / total : 0),
        abort.current.signal,
      );
      const updated = await api<MeDto>('POST', '/me/avatar/complete', { uploadId: prep.uploadId });
      useSession.setState({ me: { ...useSession.getState().me!, ...updated } });
      setMsg({ ok: true, text: t('avatar.processing') });
    } catch (e) {
      setPreview(null);
      setMsg(
        (e as Error).name === 'AbortError'
          ? { ok: true, text: t('avatar.canceled') }
          : { ok: false, text: errorText(e) },
      );
    } finally {
      abort.current = null;
      setProgress(null);
    }
  };
  const remove = async () => {
    setConfirmRemove(false);
    try {
      const updated = await api<MeDto>('DELETE', '/me/avatar');
      useSession.setState({ me: { ...useSession.getState().me!, ...updated } });
      setPreview(null);
      setMsg({ ok: true, text: t('avatar.removed') });
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    }
  };
  const hasAvatar = !!(me.avatarUrls || me.avatarUrl);
  return (
    <div className="flex items-center gap-4">
      {preview ? (
        <img
          src={preview}
          alt={t('avatar.preview')}
          width={72}
          height={72}
          className="rounded-full object-cover"
        />
      ) : (
        <Avatar userId={me.id} name={me.name} src={avatarSrc(me, 72)} size={72} />
      )}
      <div className="flex flex-col gap-1">
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            loading={progress !== null}
            onClick={() => input.current?.click()}
          >
            {hasAvatar ? t('avatar.change') : t('avatar.upload')}
          </Button>
          {progress !== null && (
            <Button type="button" size="sm" variant="ghost" onClick={() => abort.current?.abort()}>
              {t('avatar.cancel')}
            </Button>
          )}
          {hasAvatar && progress === null && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-haspopup="dialog"
              onClick={() => setConfirmRemove(true)}
            >
              {t('avatar.remove')}
            </Button>
          )}
        </div>
        <input
          ref={input}
          type="file"
          accept={IMAGE_MIME_TYPES.join(',')}
          hidden
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void upload(f);
          }}
        />
        {progress !== null && (
          <span
            role="progressbar"
            aria-label={t('avatar.uploading')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
            className="block h-1 w-40 overflow-hidden rounded-full bg-subtle"
          >
            <span
              className="block h-full bg-primary"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </span>
        )}
        <p className="text-xs text-fg-muted">{t('avatar.hint', { max: LIMITS.avatarMaxSizeMb })}</p>
        {msg && (
          <p
            role={msg.ok ? 'status' : 'alert'}
            className={msg.ok ? 'text-xs text-fg-muted' : 'text-xs text-fg-danger'}
          >
            {msg.text}
          </p>
        )}
      </div>
      <Dialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={t('avatar.removeTitle')}
        description={t('avatar.removeBody')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmRemove(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void remove()}>
              {t('avatar.remove')}
            </Button>
          </>
        }
      >
        {null}
      </Dialog>
    </div>
  );
}
