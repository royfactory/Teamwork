import { useQueryClient } from '@tanstack/react-query';
import { DND_PRESETS, type DndPreset } from '@weave/shared';
import { Button, Dialog } from '@weave/ui';
import { useState } from 'react';
import { errorText, t } from '../../i18n';
import { fullLabel } from '../../lib/format';
import { dndUntil } from '../../lib/notify';
import { useSession } from '../../stores/session';
import { clearDnd, dndKey, setDnd } from './dnd';

/** NOTI-05 알림 일시 중지: 30분 / 1시간 / 2시간 / 내일까지(내 시간대 오전 9시) / 직접 지정 */
export function DndDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const me = useSession((s) => s.me);
  const qc = useQueryClient();
  const tz = me?.timezone ?? 'Asia/Seoul';
  const [choice, setChoice] = useState<DndPreset>('1h');
  const [custom, setCustom] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = !!me?.dndUntil && Date.parse(me.dndUntil) > Date.now();

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      void qc.invalidateQueries({ queryKey: dndKey });
      onOpenChange(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    const until = dndUntil(choice, tz, new Date(), custom);
    if (!until || Date.parse(until) <= Date.now()) return setError(t('dnd.invalidTime'));
    void run(() => setDnd(until));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('dnd.title')}
      description={t('dnd.description')}
      closeLabel={t('common.close')}
      footer={
        <>
          {active && (
            <Button variant="secondary" disabled={busy} onClick={() => void run(clearDnd)}>
              {t('dnd.resume')}
            </Button>
          )}
          <Button loading={busy} onClick={save}>
            {t('dnd.pause')}
          </Button>
        </>
      }
    >
      {active && me?.dndUntil && (
        <p role="status" className="mb-3 rounded-md bg-subtle px-3 py-2 text-sm text-fg">
          {t('dnd.activeUntil', { time: fullLabel(me.dndUntil, tz) })}
        </p>
      )}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-semibold text-fg">{t('dnd.duration')}</legend>
        {DND_PRESETS.map((p) => (
          <label key={p} className="flex items-center gap-2 text-sm text-fg">
            <input
              type="radio"
              name="dnd"
              value={p}
              checked={choice === p}
              onChange={() => (setChoice(p), setError(null))}
              className="size-4 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            />
            {t(`dnd.preset.${p}`)}
          </label>
        ))}
        {choice === 'custom' && (
          <label className="ml-6 flex flex-col gap-1 text-sm text-fg">
            <span>{t('dnd.customAt')}</span>
            <input
              type="datetime-local"
              value={custom}
              onChange={(e) => (setCustom(e.target.value), setError(null))}
              className="h-9 rounded-md border border-line-strong bg-canvas px-2 text-sm text-fg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
            />
          </label>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="mt-2 text-sm text-fg-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}
