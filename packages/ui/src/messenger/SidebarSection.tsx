import { ChevronDown } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { cn } from '../cn.js';

export interface SidebarSectionProps {
  title: string;
  collapsed: boolean;
  onToggle: () => void;
  /** 제목 오른쪽 버튼들 (+, 둘러보기 등) */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * 06 §5.2 SidebarSection: 접기 셰브론 · 섹션 제목 · 버튼 (CH-08).
 * 제목 버튼이 aria-expanded로 접힘 상태를 알린다. 접혔을 때 무엇을 남길지(현재·안 읽은 대화방)는 호출하는 쪽이 정한다.
 */
export function SidebarSection({
  title,
  collapsed,
  onToggle,
  actions,
  children,
  className,
}: SidebarSectionProps) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} className={className}>
      <div className="flex items-center justify-between px-1 pb-1">
        <h2 id={`${id}-title`} className="min-w-0">
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-controls={`${id}-list`}
            onClick={onToggle}
            className="flex h-7 items-center gap-1 rounded-md px-1 text-xs font-semibold text-fg-sidebar-muted hover:bg-sidebar-hover hover:text-fg-sidebar focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-fg-on-brand"
          >
            <ChevronDown
              size={14}
              aria-hidden
              className={cn(
                'transition-transform duration-[120ms] motion-reduce:transition-none',
                collapsed && '-rotate-90',
              )}
            />
            {title}
          </button>
        </h2>
        {actions && <span className="flex">{actions}</span>}
      </div>
      <div id={`${id}-list`}>{children}</div>
    </section>
  );
}
