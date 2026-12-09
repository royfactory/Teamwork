import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../cn.js';
import { IconButton } from './IconButton.js';

export interface BannerProps {
  /** 06 §5.1 Banner: info(blue-50) / warning(amber-50) / offline(ink-900) */
  variant?: 'info' | 'warning' | 'offline';
  icon?: ReactNode;
  children: ReactNode;
  /** 오른쪽 동작 버튼들 */
  actions?: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  /** 바뀔 때 스크린리더가 읽어야 하면 (연결 상태 같은) */
  live?: boolean;
  /**
   * 놓이는 면. sidebar면 어두운 사이드바 위에서도 경계가 보이도록 레일 색 면 + text.sidebar-muted 테두리
   * (다크 테마의 bg.mention은 반투명이라 사이드바와 구분되지 않는다)
   */
  surface?: 'canvas' | 'sidebar';
  className?: string;
}

/** 06 §5.1 Banner. 상태를 색만으로 구분하지 않도록 아이콘과 문구를 함께 쓴다 */
export function Banner({
  variant = 'info',
  icon,
  children,
  actions,
  onDismiss,
  dismissLabel,
  live,
  surface = 'canvas',
  className,
}: BannerProps) {
  const dark = surface === 'sidebar' || variant === 'offline';
  return (
    <div
      role={live ? 'status' : undefined}
      data-variant={variant}
      className={cn(
        'flex items-start gap-2 rounded-lg px-3 py-2 text-sm',
        surface === 'sidebar'
          ? 'border border-fg-sidebar-muted bg-rail text-fg-sidebar'
          : [
              variant === 'info' && 'border border-line bg-mention text-fg',
              variant === 'warning' && 'border border-line bg-highlight text-fg',
              variant === 'offline' && 'bg-tooltip text-fg-on-brand',
            ],
        className,
      )}
    >
      {icon && (
        <span aria-hidden className="mt-0.5 shrink-0">
          {icon}
        </span>
      )}
      <div className="min-w-0 flex-1">
        {children}
        {actions && <div className="mt-2 flex flex-wrap gap-2">{actions}</div>}
      </div>
      {onDismiss && dismissLabel && (
        <IconButton
          label={dismissLabel}
          icon={<X size={14} />}
          onClick={onDismiss}
          tone={dark ? 'sidebar' : 'default'}
          className="-mt-0.5 -mr-1"
        />
      )}
    </div>
  );
}
