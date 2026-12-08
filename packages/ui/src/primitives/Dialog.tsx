import * as D from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../cn.js';
import { IconButton } from './IconButton.js';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  closeLabel: string;
  size?: 'sm' | 'md' | 'lg';
  children: ReactNode;
  footer?: ReactNode;
  /** 닫힐 때 포커스를 돌려줄 곳을 바꾸려면 e.preventDefault() 후 직접 옮긴다 (기본: 연 버튼으로 복귀) */
  onCloseAutoFocus?: (e: Event) => void;
}

/** 06 §5.1 Modal: sm 440 / md 560 / lg 720, radius-xl. 포커스 트랩·Esc 닫기·포커스 복귀는 Radix가 처리 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  closeLabel,
  size = 'sm',
  children,
  footer,
  onCloseAutoFocus,
}: DialogProps) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-rail/60" />
        <D.Content
          className={cn(
            'fixed top-1/2 left-1/2 z-50 flex max-h-[85vh] w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-line bg-canvas text-fg shadow-lg focus:outline-none',
            size === 'sm' ? 'max-w-[440px]' : size === 'md' ? 'max-w-[560px]' : 'max-w-[720px]',
          )}
          {...(description ? {} : { 'aria-describedby': undefined })}
          {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
        >
          <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3">
            <div>
              <D.Title className="text-2xl font-bold tracking-[-0.2px]">{title}</D.Title>
              {description && (
                <D.Description className="mt-1 text-sm text-fg-muted">{description}</D.Description>
              )}
            </div>
            <D.Close asChild>
              <IconButton label={closeLabel} icon={<X size={18} />} />
            </D.Close>
          </div>
          <div className="overflow-y-auto px-6 pb-4">{children}</div>
          {footer && (
            <div className="flex justify-end gap-2 border-t border-line px-6 py-4">{footer}</div>
          )}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
