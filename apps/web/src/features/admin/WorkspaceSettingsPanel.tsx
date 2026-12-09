import { useQuery } from '@tanstack/react-query';
import {
  IMAGE_MIME_TYPES,
  LIMITS,
  WORKSPACE_SLUG,
  type BrowseChannelDto,
  type PrepareWorkspaceIconResponse,
  type UpdateWorkspaceBody,
  type WorkspaceDetailDto,
  type WorkspaceSettingsDto,
} from '@weave/shared';
import { Banner, Button, Checkbox, Dialog, Select, Spinner, TextField } from '@weave/ui';
import { AlertTriangle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { workspaceIconSrc } from '../../lib/avatar';
import { appUrl } from '../../lib/basePath';
import { putWithProgress } from '../../lib/upload';
import { useWorkspaces, type WorkspaceState } from '../../stores/workspace';
import { qk } from '../shell/useWorkspaceData';

type Notice = { ok: boolean; text: string } | null;

const DEFAULT_SETTINGS: WorkspaceSettingsDto = {
  whoCanInvite: 'members',
  whoCanCreateChannels: 'members',
  maxFileSizeMb: LIMITS.fileMaxSizeMbDefault,
  defaultChannelIds: [],
};

/** 바뀐 값만 보낸다 (UpdateWorkspaceBody는 하나 이상 필요) */
export function settingsDiff(
  before: { name: string; slug: string; settings: WorkspaceSettingsDto },
  after: { name: string; slug: string; settings: WorkspaceSettingsDto },
  canEditSlug: boolean,
): UpdateWorkspaceBody | null {
  const b: Record<string, unknown> = {};
  if (after.name.trim() !== before.name) b.name = after.name.trim();
  if (canEditSlug && after.slug.trim().toLowerCase() !== before.slug)
    b.slug = after.slug.trim().toLowerCase();
  const s = after.settings;
  const p = before.settings;
  if (s.whoCanInvite !== p.whoCanInvite) b.whoCanInvite = s.whoCanInvite;
  if (s.whoCanCreateChannels !== p.whoCanCreateChannels)
    b.whoCanCreateChannels = s.whoCanCreateChannels;
  if (s.maxFileSizeMb !== p.maxFileSizeMb) b.maxFileSizeMb = s.maxFileSizeMb;
  const sameChannels =
    s.defaultChannelIds.length === p.defaultChannelIds.length &&
    s.defaultChannelIds.every((id) => p.defaultChannelIds.includes(id));
  if (!sameChannels) b.defaultChannelIds = s.defaultChannelIds;
  return Object.keys(b).length ? (b as UpdateWorkspaceBody) : null;
}

/**
 * WS-05 워크스페이스 설정: 이름·아이콘·기본 채널(공개만)·초대 권한·채널 생성 권한·파일 크기 한도.
 * slug는 소유자만 바꿀 수 있고, 이전 주소는 30일 동안 새 주소로 연결된다
 */
export function WorkspaceSettingsPanel({ ws }: { ws: WorkspaceState }) {
  const wid = ws.wid;
  const w = ws.workspace;
  const owner = ws.me.role === 'owner';
  const saved = { name: w.name, slug: w.slug, settings: w.settings ?? DEFAULT_SETTINGS };
  const [name, setName] = useState(saved.name);
  const [slug, setSlug] = useState(saved.slug);
  const [settings, setSettings] = useState<WorkspaceSettingsDto>(saved.settings);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const channels = useQuery({
    queryKey: qk.browse(wid, 'name'),
    queryFn: () => api<BrowseChannelDto[]>('GET', `/workspaces/${wid}/channels?sort=name`),
  });
  const publicChannels = (channels.data ?? []).filter((c) => c.type === 'public' && !c.archivedAt);
  const slugChanged = slug.trim().toLowerCase() !== saved.slug;
  const slugOk = WORKSPACE_SLUG.test(slug.trim().toLowerCase());
  const sizeOk =
    Number.isInteger(settings.maxFileSizeMb) &&
    settings.maxFileSizeMb >= 1 &&
    settings.maxFileSizeMb <= LIMITS.fileMaxSizeMbMax;
  const tooManyChannels = settings.defaultChannelIds.length > LIMITS.defaultChannelsMax;

  const set = <K extends keyof WorkspaceSettingsDto>(k: K, v: WorkspaceSettingsDto[K]) =>
    setSettings((s) => ({ ...s, [k]: v }));
  const toggleChannel = (id: string) =>
    set(
      'defaultChannelIds',
      settings.defaultChannelIds.includes(id)
        ? settings.defaultChannelIds.filter((x) => x !== id)
        : [...settings.defaultChannelIds, id],
    );

  /** L4 slug가 바뀌는 저장은 확인을 한 번 더 받는다 (이전 주소는 30일 뒤 끊긴다) */
  const [confirmSlug, setConfirmSlug] = useState<UpdateWorkspaceBody | null>(null);
  const slugUrl = (s: string) => appUrl(`/s/${s}`);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body = settingsDiff(saved, { name, slug, settings }, owner);
    if (!body) return setNotice({ ok: true, text: t('settings.saved') });
    if ('slug' in body) return setConfirmSlug(body);
    void save(body);
  };

  const save = async (body: UpdateWorkspaceBody) => {
    setConfirmSlug(null);
    setBusy(true);
    setNotice(null);
    try {
      const r = await api<WorkspaceDetailDto>('PATCH', `/workspaces/${wid}`, body);
      // 다른 멤버 화면에는 workspace.updated로 반영된다. 같은 값이 다시 와도 결과가 같다
      useWorkspaces.getState().setWorkspace(wid, r);
      setSlug(r.slug);
      setSettings(r.settings);
      setNotice({ ok: true, text: t('settings.saved') });
    } catch (err) {
      setNotice({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const generalName = publicChannels.find((c) => c.isGeneral)?.name ?? 'general';

  return (
    <div className="flex flex-col gap-6">
      <IconEditor ws={ws} />
      <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
        <TextField
          label={t('wsSettings.name')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={LIMITS.workspaceNameMaxLength}
          required
          error={name.trim() ? null : t('wsSettings.nameRequired')}
        />
        {owner ? (
          <div className="flex flex-col gap-2">
            <TextField
              label={t('wsSettings.slug')}
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              maxLength={30}
              autoCapitalize="off"
              spellCheck={false}
              hint={t('wsSettings.slugHint', {
                url: slugUrl(slug.trim().toLowerCase() || saved.slug),
              })}
              error={slugOk ? null : t('dialog.workspace.slugHint')}
            />
            {/* 바꾸면 이전 주소가 30일만 새 주소로 연결된다 (WS-05) */}
            {slugChanged && slugOk && (
              <Banner variant="warning" icon={<AlertTriangle size={14} />}>
                {t('wsSettings.slugWarning', { old: slugUrl(saved.slug), days: 30 })}
              </Banner>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-fg">{t('wsSettings.slug')}</p>
            <p className="text-sm text-fg">{saved.slug}</p>
            <p className="text-xs text-fg-subtle">{t('wsSettings.slugOwnerOnly')}</p>
          </div>
        )}
        <Select
          label={t('wsSettings.whoCanInvite')}
          value={settings.whoCanInvite}
          onChange={(e) =>
            set('whoCanInvite', e.target.value as WorkspaceSettingsDto['whoCanInvite'])
          }
          options={[
            { value: 'members', label: t('wsSettings.who.members') },
            { value: 'admins', label: t('wsSettings.who.admins') },
          ]}
          hint={
            settings.whoCanInvite === 'admins' && saved.settings.whoCanInvite === 'members'
              ? t('wsSettings.inviteAdminsHint')
              : undefined
          }
        />
        <Select
          label={t('wsSettings.whoCanCreateChannels')}
          value={settings.whoCanCreateChannels}
          onChange={(e) =>
            set(
              'whoCanCreateChannels',
              e.target.value as WorkspaceSettingsDto['whoCanCreateChannels'],
            )
          }
          options={[
            { value: 'members', label: t('wsSettings.who.members') },
            { value: 'admins', label: t('wsSettings.who.admins') },
          ]}
        />
        <TextField
          label={t('wsSettings.maxFileSize')}
          type="number"
          inputMode="numeric"
          min={1}
          max={LIMITS.fileMaxSizeMbMax}
          step={1}
          value={Number.isNaN(settings.maxFileSizeMb) ? '' : settings.maxFileSizeMb}
          onChange={(e) => set('maxFileSizeMb', e.target.valueAsNumber)}
          hint={t('wsSettings.maxFileSizeHint', { max: LIMITS.fileMaxSizeMbMax })}
          error={
            sizeOk ? null : t('wsSettings.maxFileSizeInvalid', { max: LIMITS.fileMaxSizeMbMax })
          }
        />
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-semibold text-fg">
            {t('wsSettings.defaultChannels')}
          </legend>
          <p className="text-xs text-fg-subtle">
            {t('wsSettings.defaultChannelsHint', {
              general: generalName,
              max: LIMITS.defaultChannelsMax,
            })}
          </p>
          {channels.isLoading ? (
            <Spinner label={t('common.loading')} />
          ) : channels.isError ? (
            <p role="alert" className="text-sm text-fg-danger">
              {errorText(channels.error)}{' '}
              <Button size="sm" variant="ghost" onClick={() => void channels.refetch()}>
                {t('common.retry')}
              </Button>
            </p>
          ) : (
            <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-lg border border-line p-2">
              {publicChannels
                .filter((c) => !c.isGeneral)
                .map((c) => (
                  <li key={c.id}>
                    <Checkbox
                      label={`#${c.name}`}
                      checked={settings.defaultChannelIds.includes(c.id)}
                      onChange={() => toggleChannel(c.id)}
                    />
                  </li>
                ))}
              {publicChannels.filter((c) => !c.isGeneral).length === 0 && (
                <li className="text-sm text-fg-muted">{t('wsSettings.noPublicChannels')}</li>
              )}
            </ul>
          )}
          {tooManyChannels && (
            <p className="text-xs text-fg-danger">
              {t('wsSettings.defaultChannelsTooMany', { max: LIMITS.defaultChannelsMax })}
            </p>
          )}
        </fieldset>
        {/* 알림 영역은 늘 두고 내용만 바꾼다(낭독). 비어 있을 때 간격이 한 번만 생기게 묶는다 */}
        <div>
          <div role="status">
            {notice?.ok && (
              <p className="rounded-md bg-mention px-3 py-2 text-sm text-fg">{notice.text}</p>
            )}
          </div>
          <div role="alert">
            {notice && !notice.ok && (
              <p className="rounded-md border border-danger px-3 py-2 text-sm text-fg-danger">
                {notice.text}
              </p>
            )}
          </div>
        </div>
        <div className="flex justify-end">
          <Button
            type="submit"
            loading={busy}
            disabled={!name.trim() || (owner && !slugOk) || !sizeOk || tooManyChannels}
          >
            {t('common.save')}
          </Button>
        </div>
      </form>
      <Dialog
        open={!!confirmSlug}
        onOpenChange={(o) => !o && setConfirmSlug(null)}
        title={t('wsSettings.slugConfirmTitle')}
        description={t('wsSettings.slugConfirmBody', {
          old: slugUrl(saved.slug),
          new: slugUrl(String(confirmSlug?.slug ?? '')),
          days: 30,
        })}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmSlug(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => confirmSlug && void save(confirmSlug)}>
              {t('wsSettings.slugConfirm')}
            </Button>
          </>
        }
      >
        {null}
      </Dialog>
    </div>
  );
}

/** WS-05 아이콘: 고르면 바로 미리보기 → 올리기(POST icon → PUT → complete). 처리 결과는 workspace.updated로 온다 */
function IconEditor({ ws }: { ws: WorkspaceState }) {
  const wid = ws.wid;
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [msg, setMsg] = useState<Notice>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  const src = workspaceIconSrc(ws.workspace, 72);
  // 새 아이콘 URL이 오면(처리 끝) 미리보기를 내린다
  useEffect(() => setPreview(null), [src]);
  const hasIcon = !!(ws.workspace.iconUrls || ws.workspace.iconUrl);

  const upload = async (file: File) => {
    setMsg(null);
    if (!(IMAGE_MIME_TYPES as readonly string[]).includes(file.type))
      return setMsg({ ok: false, text: t('avatar.badType') });
    if (file.size > LIMITS.workspaceIconMaxSizeMb * 1024 * 1024)
      return setMsg({
        ok: false,
        text: t('avatar.tooLarge', { max: LIMITS.workspaceIconMaxSizeMb }),
      });
    setPreview(URL.createObjectURL(file));
    setProgress(0);
    try {
      const prep = await api<PrepareWorkspaceIconResponse>('POST', `/workspaces/${wid}/icon`, {
        size: file.size,
        mime: file.type,
      });
      await putWithProgress(
        prep.upload,
        file,
        (l, total) => setProgress(total ? l / total : 0),
        new AbortController().signal,
      );
      const r = await api<WorkspaceDetailDto>('POST', `/workspaces/${wid}/icon/complete`, {
        uploadId: prep.uploadId,
      });
      useWorkspaces.getState().setWorkspace(wid, r);
      setMsg({ ok: true, text: t('wsSettings.iconProcessing') });
    } catch (e) {
      setPreview(null);
      setMsg({ ok: false, text: errorText(e) });
    } finally {
      setProgress(null);
    }
  };
  const remove = async () => {
    setConfirmRemove(false);
    try {
      const r = await api<WorkspaceDetailDto>('DELETE', `/workspaces/${wid}/icon`);
      useWorkspaces.getState().setWorkspace(wid, r);
      setPreview(null);
      setMsg({ ok: true, text: t('wsSettings.iconRemoved') });
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    }
  };

  return (
    <div className="flex items-center gap-4">
      <span className="flex size-18 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-sidebar-active text-2xl font-bold text-fg-on-brand">
        {preview || src ? (
          <img
            src={preview ?? src!}
            alt={t('wsSettings.iconAlt')}
            width={72}
            height={72}
            className="size-full object-cover"
          />
        ) : (
          <span aria-hidden>{[...ws.workspace.name][0]}</span>
        )}
      </span>
      <div className="flex flex-col gap-1">
        <p className="text-sm font-semibold text-fg">{t('wsSettings.icon')}</p>
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            loading={progress !== null}
            onClick={() => input.current?.click()}
          >
            {hasIcon ? t('wsSettings.iconChange') : t('wsSettings.iconUpload')}
          </Button>
          {hasIcon && progress === null && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-haspopup="dialog"
              onClick={() => setConfirmRemove(true)}
            >
              {t('wsSettings.iconRemove')}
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
        <p className="text-xs text-fg-muted">
          {t('wsSettings.iconHint', { max: LIMITS.workspaceIconMaxSizeMb })}
        </p>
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
        title={t('wsSettings.iconRemoveTitle')}
        description={t('wsSettings.iconRemoveBody')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmRemove(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void remove()}>
              {t('wsSettings.iconRemove')}
            </Button>
          </>
        }
      >
        {null}
      </Dialog>
    </div>
  );
}
