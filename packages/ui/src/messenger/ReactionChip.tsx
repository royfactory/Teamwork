import { SmilePlus } from 'lucide-react';
import { forwardRef, type ReactNode } from 'react';
import { cn } from '../cn.js';
import { Tooltip } from '../primitives/Tooltip.js';

export interface ReactionChipProps {
  /** 그릴 이모지 (글자 또는 이미지) */
  emoji: ReactNode;
  count: number;
  /** 내가 눌렀는가 → aria-pressed + 강조(bg.mention + 선택 테두리) */
  mine: boolean;
  /** 접근 가능한 이름 (예: ":thumbsup: 3명, 나도 누름") */
  label: string;
  /** 툴팁: 누른 사람 목록 (최대 10명 + "외 N명") */
  tooltip: string;
  onToggle: () => void;
  disabled?: boolean;
}

/** 06 §5.2 ReactionChip: 이모지 + 수 · 높이 24 · radius-md · 내가 누름(bg.mention + 선택 테두리) / 기본(bg.subtle) */
export function ReactionChip({
  emoji,
  count,
  mine,
  label,
  tooltip,
  onToggle,
  disabled,
}: ReactionChipProps) {
  return (
    <Tooltip content={tooltip}>
      <button
        type="button"
        aria-pressed={mine}
        aria-label={label}
        // 비활성이어도 툴팁(누른 사람)은 볼 수 있게 disabled 대신 aria-disabled
        aria-disabled={disabled || undefined}
        onClick={() => !disabled && onToggle()}
        className={cn(
          'inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-xs font-semibold transition-colors duration-[120ms] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus aria-disabled:cursor-default aria-disabled:opacity-60',
          mine
            ? 'border-line-selected bg-mention text-fg-link'
            : 'border-transparent bg-subtle text-fg-muted hover:border-line-strong',
        )}
      >
        <span aria-hidden className="text-sm leading-none">
          {emoji}
        </span>
        <span aria-hidden>{count}</span>
      </button>
    </Tooltip>
  );
}

/** 리액션 추가(+) 칩: 이모지 선택기를 여는 트리거로 쓴다. 아이콘만 있으므로 툴팁을 단다 */
export const ReactionAddChip = forwardRef<
  HTMLButtonElement,
  { label: string } & React.ButtonHTMLAttributes<HTMLButtonElement>
>(function ReactionAddChip({ label, ...rest }, ref) {
  return (
    <Tooltip content={label}>
      <button
        ref={ref}
        type="button"
        aria-label={label}
        className="inline-flex h-6 items-center rounded-md border border-transparent bg-subtle px-1.5 text-fg-muted hover:border-line-strong hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        {...rest}
      >
        <SmilePlus size={14} aria-hidden />
      </button>
    </Tooltip>
  );
});
