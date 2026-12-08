import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../cn.js';

export interface ToolbarProps {
  label: string;
  children: ReactNode;
  className?: string;
}

const buttons = (el: HTMLElement) =>
  [...el.querySelectorAll<HTMLElement>('button:not([disabled])')].filter(
    (b) => b.closest('[role="toolbar"]') === el,
  );

/**
 * WAI-ARIA toolbar: Tab 한 번으로 들어가고(roving tabindex), ←/→/Home/End로 버튼 사이를 옮긴다.
 * 서식 툴바(MSG-02) 등에 쓴다.
 */
export function Toolbar({ label, children, className }: ToolbarProps) {
  const ref = useRef<HTMLDivElement>(null);
  const current = useRef(0);
  const sync = () => {
    const list = ref.current ? buttons(ref.current) : [];
    if (current.current >= list.length) current.current = 0;
    list.forEach((b, i) => (b.tabIndex = i === current.current ? 0 : -1));
  };
  useLayoutEffect(sync);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = buttons(e.currentTarget);
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const next =
      e.key === 'ArrowRight'
        ? (i + 1) % list.length
        : e.key === 'ArrowLeft'
          ? (i - 1 + list.length) % list.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? list.length - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    current.current = next;
    sync();
    list[next]!.focus();
  };
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={label}
      aria-orientation="horizontal"
      onKeyDown={onKeyDown}
      onFocus={(e) => {
        const i = buttons(e.currentTarget).indexOf(e.target as HTMLElement);
        if (i >= 0 && i !== current.current) {
          current.current = i;
          sync();
        }
      }}
      className={cn('flex items-center gap-0.5', className)}
    >
      {children}
    </div>
  );
}
