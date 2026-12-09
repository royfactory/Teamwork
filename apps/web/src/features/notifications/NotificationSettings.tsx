import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LIMITS,
  WEEKDAYS,
  type DndSchedule,
  type NotificationPrefsDto,
  type UpdateNotificationPrefsBody,
  type UpdateUserPreferencesBody,
  type UserPreferencesDto,
  type Weekday,
} from '@weave/shared';
import { isDesktop, useDesktopPermission } from '../../platform/desktopBridge';
import { Button, Checkbox, Select, Spinner, Switch } from '@weave/ui';
import { X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { realtime } from '../../realtime/socket';
import { dndKey, getDnd, setDndSchedule } from './dnd';
import { notificationsSupported, requestNotifyPermission, useNotifyPermission } from './notifier';
import { disablePush, enablePush } from './push';

/**
 * NOTI-03 알림 설정 (워크스페이스별: 전역·스레드·키워드·이메일 / 사용자 단위: 소리·미리보기 숨기기),
 * NOTI-04 이 브라우저의 알림 권한, NOTI-05 요일별 방해금지 스케줄
 */
export function NotificationSettings({
  wid,
  workspaceName,
}: {
  wid: string;
  workspaceName: string;
}) {
  const qc = useQueryClient();
  const prefsKey = ['notify-prefs', wid];
  const prefs = useQuery({
    queryKey: prefsKey,
    queryFn: () => api<NotificationPrefsDto>('GET', `/workspaces/${wid}/me/notifications`),
  });
  const user = useQuery({
    queryKey: ['me', 'preferences'],
    queryFn: () => api<UserPreferencesDto>('GET', '/me/preferences'),
  });
  const [error, setError] = useState<string | null>(null);
  // 스위치·선택은 바로 저장된다 → 저장할 때마다 짧게 알린다
  const [saved, setSaved] = useState(0);

  const patchWs = async (body: UpdateNotificationPrefsBody) => {
    const before = prefs.data;
    if (before) qc.setQueryData(prefsKey, { ...before, ...body });
    try {
      qc.setQueryData(
        prefsKey,
        await api<NotificationPrefsDto>('PATCH', `/workspaces/${wid}/me/notifications`, body),
      );
      setError(null);
      setSaved((n) => n + 1);
    } catch (e) {
      if (before) qc.setQueryData(prefsKey, before);
      setError(errorText(e));
    }
  };
  const patchUser = async (body: UpdateUserPreferencesBody) => {
    const before = user.data;
    if (before) qc.setQueryData(['me', 'preferences'], { ...before, ...body });
    try {
      qc.setQueryData(
        ['me', 'preferences'],
        await api<UserPreferencesDto>('PATCH', '/me/preferences', body),
      );
      setError(null);
      setSaved((n) => n + 1);
    } catch (e) {
      if (before) qc.setQueryData(['me', 'preferences'], before);
      setError(errorText(e));
    }
  };

  if (prefs.isPending || user.isPending) return <Spinner label={t('common.loading')} />;
  if (prefs.isError || user.isError)
    return (
      <div role="alert" className="flex items-center gap-2 text-sm text-fg-danger">
        {errorText(prefs.error ?? user.error)}
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void Promise.all([prefs.refetch(), user.refetch()])}
        >
          {t('common.retry')}
        </Button>
      </div>
    );
  const p = prefs.data;
  const u = user.data;

  return (
    <div className="flex flex-col gap-5">
      <p role="status" className="sr-only">
        {saved > 0 && !error ? <span key={saved}>{t('settings.saved')}</span> : null}
      </p>
      {error && (
        <p role="alert" className="rounded-md bg-highlight px-3 py-2 text-sm text-fg">
          {error}
        </p>
      )}
      <BrowserPermission />
      <section aria-labelledby="noti-ws" className="flex flex-col gap-3">
        <h3 id="noti-ws" className="text-sm font-bold text-fg">
          {t('notifySettings.workspace', { name: workspaceName })}
        </h3>
        <Select
          label={t('notifySettings.default')}
          value={p.notifyDefault}
          onChange={(e) =>
            void patchWs({ notifyDefault: e.target.value as NotificationPrefsDto['notifyDefault'] })
          }
          options={(['all', 'mentions', 'none'] as const).map((v) => ({
            value: v,
            label: t(`notifySettings.default.${v}`),
          }))}
          hint={t('notifySettings.defaultHint')}
        />
        <Select
          label={t('notifySettings.threads')}
          value={p.notifyThreads}
          onChange={(e) =>
            void patchWs({ notifyThreads: e.target.value as NotificationPrefsDto['notifyThreads'] })
          }
          options={(['all', 'mentions'] as const).map((v) => ({
            value: v,
            label: t(`notifySettings.threads.${v}`),
          }))}
        />
        <Keywords keywords={p.keywords} onSave={(keywords) => void patchWs({ keywords })} />
        <Switch
          label={t('notifySettings.email')}
          checked={p.emailNotify}
          description={t('notifySettings.emailHint')}
          onCheckedChange={(v) => void patchWs({ emailNotify: v })}
        />
      </section>
      <section aria-labelledby="noti-user" className="flex flex-col gap-3">
        <h3 id="noti-user" className="text-sm font-bold text-fg">
          {t('notifySettings.allWorkspaces')}
        </h3>
        <Switch
          label={t('notifySettings.sound')}
          checked={u.notifySound}
          onCheckedChange={(v) => void patchUser({ notifySound: v })}
        />
        <Switch
          label={t('notifySettings.hidePreview')}
          checked={!u.notifyShowPreview}
          onCheckedChange={(v) => void patchUser({ notifyShowPreview: !v })}
        />
      </section>
      <DndScheduleEditor />
    </div>
  );
}

/** NOTI-04 DESK-02 데스크톱 앱: OS 알림 권한 (셸 getInfo). 거부면 시스템 설정 안내 */
function DesktopPermission() {
  const { permission, known } = useDesktopPermission();
  return (
    <section
      aria-labelledby="noti-os"
      className="flex flex-col gap-2 rounded-lg border border-line p-3"
    >
      <h3 id="noti-os" className="text-sm font-bold text-fg">
        {t('desktop.osPermission')}
      </h3>
      <p className="text-sm text-fg-muted">
        {!known
          ? t('common.loading')
          : permission === 'granted'
            ? t('desktop.osPermissionGranted')
            : t('desktop.osPermissionDenied')}
      </p>
    </section>
  );
}

function BrowserPermission() {
  const permission = useNotifyPermission((s) => s.permission);
  // 데스크톱 앱은 OS가 알림 권한을 관리한다 (브라우저 권한 안내가 맞지 않는다)
  if (isDesktop()) return <DesktopPermission />;
  if (!notificationsSupported())
    return <p className="text-sm text-fg-muted">{t('notifySettings.unsupported')}</p>;
  return (
    <section
      aria-labelledby="noti-browser"
      className="flex flex-col gap-2 rounded-lg border border-line p-3"
    >
      <h3 id="noti-browser" className="text-sm font-bold text-fg">
        {t('notifySettings.browser')}
      </h3>
      <p className="text-sm text-fg-muted">{t(`notifySettings.permission.${permission}`)}</p>
      {permission === 'default' && (
        <Button
          size="sm"
          className="self-start"
          onClick={() =>
            void requestNotifyPermission().then((r) => {
              realtime.resendFocus();
              if (r === 'granted') void enablePush();
              else void disablePush();
            })
          }
        >
          {t('notify.enable')}
        </Button>
      )}
    </section>
  );
}

function Keywords({ keywords, onSave }: { keywords: string[]; onSave: (k: string[]) => void }) {
  const [text, setText] = useState('');
  const add = (e: FormEvent) => {
    e.preventDefault();
    const words = text
      .split(',')
      .map((w) => w.trim())
      .filter((w) => w && w.length <= LIMITS.notifyKeywordMaxLength);
    if (!words.length) return;
    const next = [...keywords];
    for (const w of words) if (!next.some((k) => k.toLowerCase() === w.toLowerCase())) next.push(w);
    onSave(next.slice(0, LIMITS.notifyKeywordsMax));
    setText('');
  };
  const full = keywords.length >= LIMITS.notifyKeywordsMax;
  return (
    <div className="flex flex-col gap-1">
      <form onSubmit={add} className="flex items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-semibold text-fg">{t('notifySettings.keywords')}</span>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={LIMITS.notifyKeywordMaxLength * 4}
            disabled={full}
            aria-describedby="noti-kw-hint"
            placeholder={t('notifySettings.keywordsPlaceholder')}
            className="h-9 rounded-md border border-line-strong bg-canvas px-3 text-sm text-fg placeholder:text-fg-subtle focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus disabled:opacity-50"
          />
        </label>
        <Button type="submit" variant="secondary" disabled={full || !text.trim()}>
          {t('notifySettings.keywordsAdd')}
        </Button>
      </form>
      <p id="noti-kw-hint" className="text-xs text-fg-muted">
        {t('notifySettings.keywordsHint', {
          max: LIMITS.notifyKeywordsMax,
          count: keywords.length,
        })}
      </p>
      {keywords.length > 0 && (
        <ul className="flex flex-wrap gap-1" aria-label={t('notifySettings.keywords')}>
          {keywords.map((k) => (
            <li key={k}>
              <button
                type="button"
                onClick={() => onSave(keywords.filter((x) => x !== k))}
                aria-label={t('notifySettings.keywordRemove', { k })}
                className="inline-flex h-6 items-center gap-1 rounded-md border border-line bg-subtle px-2 text-xs text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                {k}
                <X size={12} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Row = { on: boolean; start: string; end: string };
const toRows = (s: DndSchedule | null): Record<Weekday, Row> =>
  Object.fromEntries(
    WEEKDAYS.map((d) => {
      const r = s?.[d];
      return [
        d,
        r ? { on: true, start: r[0], end: r[1] } : { on: false, start: '22:00', end: '08:00' },
      ];
    }),
  ) as Record<Weekday, Row>;

/** NOTI-05 요일별 방해금지 (내 시간대 기준, 끝이 시작보다 이르면 다음 날까지) */
function DndScheduleEditor() {
  const dnd = useQuery({ queryKey: dndKey, queryFn: getDnd });
  const qc = useQueryClient();
  const [rows, setRows] = useState<Record<Weekday, Row> | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (dnd.isPending) return <Spinner label={t('common.loading')} />;
  if (dnd.isError) return null;
  const cur = rows ?? toRows(dnd.data.schedule);
  const set = (d: Weekday, patch: Partial<Row>) =>
    setRows({ ...cur, [d]: { ...cur[d], ...patch } });
  const invalid = WEEKDAYS.some((d) => cur[d].on && cur[d].start === cur[d].end);
  const save = async () => {
    const schedule: DndSchedule = {};
    for (const d of WEEKDAYS) if (cur[d].on) schedule[d] = [cur[d].start, cur[d].end];
    setBusy(true);
    try {
      const r = await setDndSchedule(Object.keys(schedule).length ? schedule : null);
      qc.setQueryData(dndKey, r);
      setRows(null);
      setMsg({ ok: true, text: t('settings.saved') });
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="noti-dnd" className="flex flex-col gap-2">
      <h3 id="noti-dnd" className="text-sm font-bold text-fg">
        {t('dnd.schedule')}
      </h3>
      <p className="text-xs text-fg-muted">{t('dnd.scheduleHint')}</p>
      <ul className="flex flex-col gap-1">
        {WEEKDAYS.map((d) => (
          <li key={d} className="flex flex-wrap items-center gap-2">
            <Checkbox
              className="w-24"
              label={t(`weekday.${d}`)}
              checked={cur[d].on}
              onChange={(e) => set(d, { on: e.target.checked })}
            />
            <input
              type="time"
              aria-label={t('dnd.startOf', { day: t(`weekday.${d}`) })}
              value={cur[d].start}
              disabled={!cur[d].on}
              onChange={(e) => set(d, { start: e.target.value })}
              className="h-8 rounded-md border border-line-strong bg-canvas px-2 text-sm text-fg disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
            />
            <span aria-hidden className="text-fg-muted">
              ~
            </span>
            <input
              type="time"
              aria-label={t('dnd.endOf', { day: t(`weekday.${d}`) })}
              value={cur[d].end}
              disabled={!cur[d].on}
              onChange={(e) => set(d, { end: e.target.value })}
              className="h-8 rounded-md border border-line-strong bg-canvas px-2 text-sm text-fg disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
            />
            {cur[d].on && cur[d].end < cur[d].start && (
              <span className="text-xs text-fg-subtle">{t('dnd.nextDay')}</span>
            )}
          </li>
        ))}
      </ul>
      {invalid && (
        <p role="alert" className="text-xs text-fg-danger">
          {t('dnd.sameTime')}
        </p>
      )}
      {msg && (
        <p
          role={msg.ok ? 'status' : 'alert'}
          className={msg.ok ? 'text-xs text-fg-muted' : 'text-xs text-fg-danger'}
        >
          {msg.text}
        </p>
      )}
      <Button
        size="sm"
        className="self-start"
        variant="secondary"
        loading={busy}
        disabled={invalid}
        onClick={() => void save()}
      >
        {t('dnd.scheduleSave')}
      </Button>
    </section>
  );
}
