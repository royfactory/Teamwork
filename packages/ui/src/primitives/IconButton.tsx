import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../cn.js';

/** 아이콘만 있는 버튼은 반드시 label(aria-label + title)을 받는다 (06 §4.6) */
export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'aria-label'
> {
  label: string;
  icon: ReactNode;
  size?: 28 | 32;
  tone?: 'default' | 'sidebar';
  /** 토글 버튼(서식 툴바 등)의 눌림 상태 → aria-pressed (06 §5.1 pressed) */
  pressed?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, size = 28, tone = 'default', pressed, className, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-md transition-colors duration-[120ms] focus-visible:outline-2 focus-visible:outline-offset-2',
        size === 28 ? 'size-7' : 'size-8',
        tone === 'sidebar'
          ? 'text-fg-sidebar hover:bg-sidebar-hover focus-visible:outline-fg-on-brand'
          : 'text-fg-muted hover:bg-muted hover:text-fg focus-visible:outline-focus',
        pressed &&
          tone !== 'sidebar' &&
          // 눌림: 색 + 안쪽 테두리(모양 단서, 06 §8)
          'bg-mention text-fg-link ring-1 ring-fg-link ring-inset hover:bg-mention hover:text-fg-link',
        className,
      )}
      {...rest}
    >
      {icon}
    </button>
  );
});
