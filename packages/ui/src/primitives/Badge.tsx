import { cn } from '../cn.js';

export interface BadgeProps {
  /** dot이면 무시한다 */
  count?: number;
  /**
   * 스크린리더 문구(예: "멘션 3개"). 보이는 숫자는 aria-hidden이고 이 문구가 대신 읽힌다.
   * 바깥 요소(링크 aria-label 등)가 이미 같은 내용을 말하면 생략한다 → 뱃지 전체가 aria-hidden
   */
  label?: string;
  /** 06 §5.1: mention(red) / count(ink-600) / dot(개수를 모를 때) */
  variant?: 'mention' | 'count' | 'dot';
  cap?: number;
  className?: string;
  /** dot이 놓이는 면: 어두운 면(사이드바)이면 흰 점, 밝은 면이면 블루 점 */
  dotTone?: 'onDark' | 'onLight';
}

/** 06 §5.1 Badge: 99를 넘으면 99+ (NOTI-01) */
export function Badge({
  count = 0,
  label,
  variant = 'mention',
  cap = 99,
  className,
  dotTone = 'onDark',
}: BadgeProps) {
  if (variant !== 'dot' && count <= 0) return null;
  // 앞 공백: 링크 이름에서 앞 글자와 붙어 읽히지 않게
  const sr = label ? <span className="sr-only">{` ${label}`}</span> : null;
  if (variant === 'dot')
    return (
      <span className={cn('inline-flex items-center', className)}>
        <span
          aria-hidden
          className={cn(
            'size-2 rounded-full',
            dotTone === 'onDark' ? 'bg-fg-on-brand' : 'bg-mention-bar',
          )}
        />
        {sr}
      </span>
    );
  return (
    <span className={cn('inline-flex', className)}>
      <span
        aria-hidden
        className={cn(
          'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-xs font-bold whitespace-nowrap text-fg-on-brand',
          variant === 'count' ? 'bg-badge-count' : 'bg-badge',
        )}
      >
        {count > cap ? `${cap}+` : count}
      </span>
      {sr}
    </span>
  );
}
