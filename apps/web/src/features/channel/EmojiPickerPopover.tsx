import { EmojiPicker, Popover, Spinner } from '@weave/ui';
import { useState, type ReactNode } from 'react';
import { t } from '../../i18n';
import { recentEmoji, rememberEmoji, useEmojiData } from '../../lib/emoji';

/** MSG-04 / MSG-07 / PRES-03 이모지 선택기. 데이터는 열 때 불러온다(별도 청크) */
function PickerBody({ onPick }: { onPick: (name: string) => void }) {
  const data = useEmojiData();
  if (!data)
    return (
      <div className="p-6 text-center text-fg-muted">
        <Spinner label={t('emoji.loading')} />
      </div>
    );
  return (
    <EmojiPicker
      emojis={data.list}
      groups={data.groups}
      recent={recentEmoji()}
      labels={{
        search: t('emoji.search'),
        recent: t('emoji.recent'),
        empty: t('emoji.empty'),
      }}
      onPick={(n) => {
        rememberEmoji(n);
        onPick(n);
      }}
    />
  );
}

export function EmojiPickerPopover({
  trigger,
  onPick,
  side = 'top',
  onOpenChange,
  onCloseAutoFocus,
}: {
  trigger: ReactNode;
  onPick: (name: string) => void;
  side?: 'top' | 'bottom';
  onOpenChange?: (open: boolean) => void;
  /** 고른 뒤 포커스를 둘 곳 (작성기면 에디터로) */
  onCloseAutoFocus?: (e: Event) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      label={t('emoji.picker')}
      trigger={trigger}
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        onOpenChange?.(o);
      }}
      side={side}
      align="end"
      {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
    >
      {open && (
        <PickerBody
          onPick={(n) => {
            setOpen(false);
            onOpenChange?.(false);
            onPick(n);
          }}
        />
      )}
    </Popover>
  );
}
