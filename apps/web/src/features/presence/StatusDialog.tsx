import {
  STATUS_DURATIONS,
  STATUS_PRESETS,
  type MeDto,
  type SetStatusBody,
  type StatusDuration,
} from '@weave/shared';
import { Button, Dialog, IconButton, Select, TextField } from '@weave/ui';
import { Smile } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api } from '../../api/client';
import { errorText, t, type MessageKey } from '../../i18n';
import { emojiChar } from '../../lib/emoji';
import { statusExpiresAt, zonedLocalToIso } from '../../lib/time';
import { useSession } from '../../stores/session';
import { EmojiPickerPopover } from '../channel/EmojiPickerPopover';

/** PRES-03 상태 메시지: 프리셋 · 이모지 · 문구(100자) · 만료(사용자 시간대 기준으로 계산) */
export function StatusDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const me = useSession((s) => s.me)!;
  const [emoji, setEmoji] = useState<string | null>(me.statusEmoji);
  const [text, setText] = useState(me.statusText ?? '');
  const [duration, setDuration] = useState<StatusDuration>('never');
  const [custom, setCustom] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!emoji && !text.trim()) return setError(t('status.needOne'));
    const expiresAt =
      duration === 'custom'
        ? zonedLocalToIso(custom, me.timezone)
        : statusExpiresAt(duration, me.timezone);
    setBusy(true);
    try {
      const updated = await api<MeDto>('PUT', '/me/status', {
        emoji,
        text: text.trim(),
        expiresAt,
      } satisfies SetStatusBody);
      useSession.setState({ me: updated });
      onOpenChange(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const clear = async () => {
    setBusy(true);
    try {
      const updated = await api<MeDto>('DELETE', '/me/status');
      useSession.setState({ me: updated });
      onOpenChange(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('status.title')}
      closeLabel={t('common.close')}
    >
      <form onSubmit={save} className="flex flex-col gap-4">
        {error && (
          <p role="alert" className="rounded-md bg-highlight px-3 py-2 text-sm text-fg">
            {error}
          </p>
        )}
        <div className="flex items-end gap-2">
          <EmojiPickerPopover
            side="bottom"
            trigger={
              <IconButton
                label={emoji ? t('status.emojiCurrent', { name: `:${emoji}:` }) : t('status.emoji')}
                size={32}
                icon={
                  emoji ? (
                    <span className="text-lg">{emojiChar(emoji) ?? `:${emoji}:`}</span>
                  ) : (
                    <Smile size={18} />
                  )
                }
                className="mb-0.5 border border-line-strong"
              />
            }
            onPick={setEmoji}
          />
          <TextField
            className="flex-1"
            label={t('status.text')}
            value={text}
            maxLength={100}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <fieldset>
          <legend className="text-sm font-semibold text-fg">{t('status.presets')}</legend>
          <ul className="mt-1 flex flex-col">
            {STATUS_PRESETS.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  // 고른 프리셋은 눌린 상태로 알린다
                  aria-pressed={emoji === p.emoji && text === t(p.i18nKey as MessageKey)}
                  onClick={() => {
                    setEmoji(p.emoji);
                    setText(t(p.i18nKey as MessageKey));
                    setDuration(p.duration);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-fg hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
                >
                  <span aria-hidden>{emojiChar(p.emoji) ?? `:${p.emoji}:`}</span>
                  {t(p.i18nKey as MessageKey)}
                  <span className="ml-auto text-xs text-fg-subtle">
                    {t(`status.duration.${p.duration}`)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </fieldset>
        <Select
          label={t('status.expires')}
          value={duration}
          onChange={(e) => setDuration(e.target.value as StatusDuration)}
          options={STATUS_DURATIONS.map((d) => ({ value: d, label: t(`status.duration.${d}`) }))}
        />
        {duration === 'custom' && (
          <TextField
            label={t('status.customAt')}
            type="datetime-local"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            required
          />
        )}
        <div className="flex justify-between gap-2">
          {me.statusEmoji || me.statusText ? (
            <Button type="button" variant="secondary" onClick={() => void clear()} disabled={busy}>
              {t('status.clear')}
            </Button>
          ) : (
            <span />
          )}
          <Button type="submit" loading={busy}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
