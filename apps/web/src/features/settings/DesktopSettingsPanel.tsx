import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DesktopSettings, UpdateDesktopSettingsArgs } from '@weave/shared';
import { Button, Spinner, Switch } from '@weave/ui';
import { useState } from 'react';
import { t } from '../../i18n';
import { getDesktopSettings, updateDesktopSettings } from '../../platform/desktopBridge';

export const desktopSettingsKey = ['desktop', 'settings'] as const;

/** DESK-02·03 이 기기의 데스크톱 앱 설정 (계정 설정이 아니다). 데스크톱 앱에서만 보인다 */
export function DesktopSettingsPanel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: desktopSettingsKey, queryFn: getDesktopSettings });
  const [error, setError] = useState(false);
  if (q.isError)
    return (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-sm text-fg-danger">{t('desktop.settingsLoadFailed')}</p>
        <Button size="sm" variant="secondary" onClick={() => void q.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    );
  if (!q.data) return <Spinner label={t('common.loading')} />;
  const s = q.data;
  const patch = (args: UpdateDesktopSettingsArgs) => {
    setError(false);
    const prev = s;
    qc.setQueryData<DesktopSettings>(desktopSettingsKey, { ...s, ...args });
    void updateDesktopSettings(args)
      .then((next) => qc.setQueryData(desktopSettingsKey, next))
      .catch(() => {
        qc.setQueryData(desktopSettingsKey, prev);
        setError(true);
      });
  };
  return (
    <section aria-labelledby="desktop-settings" className="flex flex-col gap-3">
      <h3 id="desktop-settings" className="text-sm font-bold text-fg">
        {t('desktop.settingsTitle')}
      </h3>
      <p className="text-xs text-fg-muted">{t('desktop.settingsHint')}</p>
      <Switch
        label={t('desktop.closeToTray')}
        description={t('desktop.closeToTrayHint')}
        checked={s.closeToTray}
        onCheckedChange={(v) => patch({ closeToTray: v })}
      />
      <Switch
        label={t('desktop.launchAtLogin')}
        checked={s.launchAtLogin}
        onCheckedChange={(v) => patch({ launchAtLogin: v })}
      />
      <Switch
        label={t('desktop.flashOnMention')}
        description={t('desktop.flashOnMentionHint')}
        checked={s.flashOnMention}
        onCheckedChange={(v) => patch({ flashOnMention: v })}
      />
      <p role="alert" className="text-sm text-fg-danger">
        {error ? t('desktop.settingsSaveFailed') : null}
      </p>
    </section>
  );
}
