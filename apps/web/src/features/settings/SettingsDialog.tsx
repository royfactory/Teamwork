import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { MeDto, SessionDto, UpdateMeBody } from '@weave/shared';
import {
  Button,
  Dialog,
  Select,
  Spinner,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TextField,
} from '@weave/ui';
import { Monitor, Globe } from 'lucide-react';
import { lazy, Suspense, useMemo, useState, type FormEvent } from 'react';
import { AvatarEditor } from './AvatarEditor';
import { DesktopSettingsPanel } from './DesktopSettingsPanel';
import { isDesktop } from '../../platform/desktopBridge';

const NotificationSettings = lazy(() =>
  import('../notifications/NotificationSettings').then((m) => ({
    default: m.NotificationSettings,
  })),
);
import { api } from '../../api/client';
import {
  BROWSER_LANGUAGE,
  errorText,
  localeFromPref,
  prefFromLocale,
  t,
  type LanguagePreference,
} from '../../i18n';
import { browserTimeZone, describeUserAgent, fullLabel, timeZones } from '../../lib/format';
import { useSession } from '../../stores/session';
import { qk } from '../shell/useWorkspaceData';

type Notice = { ok: boolean; text: string } | null;

export type SettingsTab = 'profile' | 'general' | 'notifications' | 'desktop' | 'security';

/** 설정: 프로필(AUTH-06), 알림(NOTI-03~05, 이 워크스페이스), 보안 > 로그인된 기기(AUTH-05) */
export function SettingsDialog({
  open,
  onOpenChange,
  wid,
  workspaceName,
  initialTab = 'profile',
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  wid: string;
  workspaceName: string;
  initialTab?: SettingsTab;
}) {
  const me = useSession((s) => s.me);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('settings.title')}
      closeLabel={t('common.close')}
      size="md"
    >
      {me ? (
        <Tabs defaultValue={initialTab}>
          <TabsList label={t('settings.tabs')}>
            <TabsTrigger value="profile">{t('settings.profile')}</TabsTrigger>
            <TabsTrigger value="general">{t('settings.general')}</TabsTrigger>
            <TabsTrigger value="notifications">{t('settings.notifications')}</TabsTrigger>
            {isDesktop() && <TabsTrigger value="desktop">{t('desktop.settingsTab')}</TabsTrigger>}
            <TabsTrigger value="security">{t('settings.security')}</TabsTrigger>
          </TabsList>
          <TabsContent value="profile">
            <ProfileForm me={me} />
          </TabsContent>
          <TabsContent value="general">
            <LanguageSettings me={me} />
          </TabsContent>
          <TabsContent value="notifications">
            <Suspense fallback={<Spinner label={t('common.loading')} />}>
              <NotificationSettings wid={wid} workspaceName={workspaceName} />
            </Suspense>
          </TabsContent>
          {isDesktop() && (
            <TabsContent value="desktop">
              <DesktopSettingsPanel />
            </TabsContent>
          )}
          <TabsContent value="security">
            <Sessions timeZone={me.timezone} />
          </TabsContent>
        </Tabs>
      ) : (
        <Spinner label={t('common.loading')} />
      )}
    </Dialog>
  );
}

/**
 * UX-07 언어: 브라우저 따르기 / 한국어 / English. 서버(PATCH /me locale, null = 브라우저 따르기)에 저장한다.
 * 응답(MeDto)을 세션에 넣으면 lib/languageSync.ts가 캐시를 고치고 다시 불러온다. 다른 기기는 me.updated로 따라온다.
 * 방향키로 고르는 중에 다시 불러오지 않게 [저장]을 따로 둔다
 */
function LanguageSettings({ me }: { me: MeDto }) {
  const saved = prefFromLocale(me.locale);
  const [pref, setPref] = useState<LanguagePreference>(saved);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const langName = (l: 'ko' | 'en') => t(`settings.language.${l}`);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setNotice(null);
        try {
          const body: UpdateMeBody = { locale: localeFromPref(pref) };
          const updated = await api<MeDto>('PATCH', '/me', body);
          useSession.setState({ me: updated });
        } catch (err) {
          setNotice({ ok: false, text: errorText(err) });
        } finally {
          setBusy(false);
        }
      }}
    >
      <Select
        label={t('settings.language')}
        hint={t('settings.languageHint')}
        value={pref}
        onChange={(e) => setPref(e.target.value as LanguagePreference)}
        options={[
          {
            value: 'auto',
            label: t('settings.language.auto', { lang: langName(BROWSER_LANGUAGE) }),
          },
          { value: 'ko', label: langName('ko'), lang: 'ko' },
          { value: 'en', label: langName('en'), lang: 'en' },
        ]}
      />
      <NoticeLine notice={notice} />
      <div>
        <Button type="submit" disabled={pref === saved || busy}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}

function NoticeLine({ notice }: { notice: Notice }) {
  if (!notice) return null;
  return (
    <p
      role={notice.ok ? 'status' : 'alert'}
      className={`rounded-md px-3 py-2 text-sm ${notice.ok ? 'bg-mention text-fg' : 'bg-highlight text-fg'}`}
    >
      {notice.text}
    </p>
  );
}

/** AUTH-06 아바타·이름·표시 이름·직함·시간대 */
function ProfileForm({ me }: { me: MeDto }) {
  const [name, setName] = useState(me.name);
  const [displayName, setDisplayName] = useState(me.displayName ?? '');
  const [title, setTitle] = useState(me.title ?? '');
  const [timezone, setTimezone] = useState(me.timezone);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const browserTz = browserTimeZone();
  const zones = useMemo(() => timeZones(me.timezone), [me.timezone]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body: UpdateMeBody = {
      ...(name.trim() !== me.name ? { name: name.trim() } : {}),
      ...(displayName.trim() !== (me.displayName ?? '')
        ? { displayName: displayName.trim() || null }
        : {}),
      ...(title.trim() !== (me.title ?? '') ? { title: title.trim() || null } : {}),
      ...(timezone !== me.timezone ? { timezone } : {}),
    };
    if (Object.keys(body).length === 0) return setNotice({ ok: true, text: t('settings.saved') });
    setBusy(true);
    try {
      const updated = await api<MeDto>('PATCH', '/me', body);
      // 다른 멤버 화면에는 user.updated 이벤트로 반영된다
      useSession.setState({ me: updated });
      setNotice({ ok: true, text: t('settings.saved') });
    } catch (err) {
      setNotice({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <NoticeLine notice={notice} />
      <AvatarEditor me={me} />
      <TextField
        label={t('settings.name')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={80}
        required
        autoComplete="name"
      />
      <TextField
        label={t('settings.displayName')}
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
        maxLength={80}
        hint={t('settings.displayNameHint')}
        autoComplete="nickname"
      />
      <TextField
        label={t('settings.jobTitle')}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={100}
        autoComplete="organization-title"
      />
      <div className="flex items-end gap-2">
        <Select
          className="min-w-0 flex-1"
          label={t('settings.timezone')}
          value={timezone}
          onChange={(e) => setTimezone(e.target.value)}
          options={zones.map((z) => ({ value: z, label: z }))}
          hint={browserTz ? t('settings.timezoneHint', { tz: browserTz }) : undefined}
        />
        {browserTz && browserTz !== timezone && (
          <Button
            type="button"
            variant="secondary"
            className="mb-5"
            onClick={() => setTimezone(browserTz)}
          >
            {t('settings.useBrowserTz')}
          </Button>
        )}
      </div>
      <div className="flex justify-end">
        <Button type="submit" loading={busy} disabled={!name.trim()}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}

/** AUTH-05 로그인된 기기: 기기 종류, 마지막 접속, 대략적 위치(IP), 개별·다른 모든 기기 로그아웃 */
function Sessions({ timeZone }: { timeZone: string }) {
  const qc = useQueryClient();
  const [notice, setNotice] = useState<Notice>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const sessions = useQuery({
    queryKey: qk.sessions,
    queryFn: () => api<SessionDto[]>('GET', '/me/sessions'),
  });
  const list = [...(sessions.data ?? [])].sort(
    (a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt.localeCompare(a.lastSeenAt),
  );
  const others = list.filter((s) => !s.current);
  const deviceName = (s: SessionDto) =>
    s.clientType === 'desktop' ? t('settings.deviceDesktop') : t('settings.deviceWeb');

  const revoke = async (s: SessionDto) => {
    setBusy(s.id);
    try {
      await api('DELETE', `/me/sessions/${s.id}`);
      setNotice({ ok: true, text: t('settings.signedOut') });
      await qc.invalidateQueries({ queryKey: qk.sessions });
    } catch (e) {
      setNotice({ ok: false, text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };
  const revokeOthers = async () => {
    setBusy('others');
    try {
      const r = await api<{ revoked: number }>('POST', '/me/sessions/revoke-others');
      setNotice({ ok: true, text: t('settings.signOutOthersDone', { count: r.revoked }) });
      setConfirming(false);
      await qc.invalidateQueries({ queryKey: qk.sessions });
    } catch (e) {
      setNotice({ ok: false, text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="sessions-title" className="flex flex-col gap-3">
      <div>
        <h3 id="sessions-title" className="text-sm font-bold text-fg">
          {t('settings.sessions')}
        </h3>
        <p className="text-xs text-fg-muted">{t('settings.sessionsHint')}</p>
      </div>
      <NoticeLine notice={notice} />
      {sessions.isLoading ? (
        <Spinner label={t('common.loading')} />
      ) : sessions.isError ? (
        <p role="alert" className="text-sm text-fg-danger">
          {errorText(sessions.error)}{' '}
          <Button size="sm" variant="ghost" onClick={() => void sessions.refetch()}>
            {t('common.retry')}
          </Button>
        </p>
      ) : (
        <ul
          aria-labelledby="sessions-title"
          className="divide-y divide-line rounded-lg border border-line"
        >
          {list.map((s) => {
            const ua = describeUserAgent(s.userAgent);
            return (
              <li key={s.id} className="flex items-center gap-3 px-3 py-2.5">
                <span className="text-fg-muted" aria-hidden>
                  {s.clientType === 'desktop' ? <Monitor size={20} /> : <Globe size={20} />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-sm font-semibold text-fg">
                    {deviceName(s)}
                    {ua && <span className="font-normal text-fg-muted">{ua}</span>}
                    {s.current && (
                      <span className="rounded-full bg-mention px-2 py-0.5 text-xs font-bold text-fg-link">
                        {t('settings.current')}
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-fg-subtle">
                    {t('settings.lastSeen', { time: fullLabel(s.lastSeenAt, timeZone) })} ·{' '}
                    {s.ip ? t('settings.location', { ip: s.ip }) : t('settings.locationUnknown')}
                  </p>
                </div>
                {!s.current && (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={busy === s.id}
                    aria-label={t('settings.signOutDevice', {
                      device: [deviceName(s), ua].filter(Boolean).join(' '),
                    })}
                    onClick={() => void revoke(s)}
                  >
                    {t('settings.signOut')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {sessions.data &&
        (others.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('settings.noOtherSessions')}</p>
        ) : confirming ? (
          <div
            role="group"
            aria-labelledby="revoke-others-q"
            className="rounded-lg border border-line bg-subtle p-3"
          >
            <p id="revoke-others-q" className="text-sm text-fg">
              {t('settings.signOutOthersConfirm')}
            </p>
            <div className="mt-2 flex justify-end gap-2">
              <Button size="sm" variant="secondary" autoFocus onClick={() => setConfirming(false)}>
                {t('common.cancel')}
              </Button>
              <Button size="sm" variant="danger" loading={busy === 'others'} onClick={revokeOthers}>
                {t('settings.signOutOthers')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end">
            <Button variant="danger" onClick={() => setConfirming(true)}>
              {t('settings.signOutOthers')}
            </Button>
          </div>
        ))}
    </section>
  );
}
