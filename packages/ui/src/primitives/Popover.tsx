import * as P from '@radix-ui/react-popover';
import type { ReactNode } from 'react';
import { cn } from '../cn.js';

export interface PopoverProps {
  /** 트리거 하나 (button 등). aria-haspopup/expanded는 Radix가 붙인다 */
  trigger: ReactNode;
  children: ReactNode;
  /** 팝오버 내용의 접근 가능한 이름 */
  label: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  className?: string;
  /** 닫힐 때 포커스를 돌릴 곳을 바꾸려면 e.preventDefault() 후 직접 옮긴다 (기본: 트리거) */
  onCloseAutoFocus?: (e: Event) => void;
}

/** 06 §5.1 팝오버: radius-lg, shadow-md, Esc·바깥 클릭으로 닫고 포커스를 트리거로 돌린다 (Radix) */
export function Popover({
  trigger,
  children,
  label,
  open,
  onOpenChange,
  side = 'bottom',
  align = 'start',
  className,
  onCloseAutoFocus,
}: PopoverProps) {
  return (
    <P.Root {...(open !== undefined ? { open } : {})} {...(onOpenChange ? { onOpenChange } : {})}>
      <P.Trigger asChild>{trigger}</P.Trigger>
      <P.Portal>
        <P.Content
          aria-label={label}
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
          className={cn(
            'z-50 rounded-lg border border-line bg-canvas text-fg shadow-md focus:outline-none',
            className,
          )}
        >
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
