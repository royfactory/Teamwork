import * as T from '@radix-ui/react-tooltip';
import type { ReactNode } from 'react';

export interface TooltipProps {
  /** 툴팁 내용. 비어 있으면 툴팁 없이 children만 그린다 */
  content: ReactNode;
  /** 포커스를 받을 수 있는 요소 하나 (button, a, tabIndex=0) */
  children: ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  /** 06 §5.1 지연 400ms */
  delayMs?: number;
}

/** 06 §5.1 Tooltip: ink-900 배경 + 흰 caption. 마우스와 키보드 포커스 모두에서 열리고 Esc로 닫힌다 */
export function Tooltip({ content, children, side = 'top', delayMs = 400 }: TooltipProps) {
  if (content === null || content === undefined || content === '') return <>{children}</>;
  return (
    <T.Provider delayDuration={delayMs}>
      <T.Root>
        <T.Trigger asChild>{children}</T.Trigger>
        <T.Portal>
          <T.Content
            side={side}
            sideOffset={4}
            collisionPadding={8}
            className="z-50 max-w-xs rounded-md border border-line bg-tooltip px-2 py-1 text-xs text-fg-on-brand shadow-md"
          >
            {content}
          </T.Content>
        </T.Portal>
      </T.Root>
    </T.Provider>
  );
}
