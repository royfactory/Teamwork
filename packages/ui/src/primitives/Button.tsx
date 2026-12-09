import { cva, type VariantProps } from 'class-variance-authority';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '../cn.js';
import { Spinner } from './Spinner.js';

// 06 §5.1 Button: primary / secondary / ghost / danger · sm 28 / md 36 / lg 44
const button = cva(
  'inline-flex items-center justify-center gap-2 font-semibold transition-colors duration-[120ms] disabled:cursor-not-allowed disabled:opacity-50 aria-busy:cursor-progress aria-busy:opacity-75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-fg-on-brand hover:bg-primary-hover active:bg-primary-active',
        secondary: 'border border-line-strong bg-canvas text-fg hover:bg-muted',
        ghost: 'text-fg hover:bg-muted',
        danger: 'bg-danger text-fg-on-brand hover:bg-danger-hover',
      },
      size: {
        sm: 'h-7 rounded-md px-3 text-sm',
        md: 'h-9 rounded-md px-4 text-sm',
        lg: 'h-11 rounded-full px-6 text-base',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof button> {
  /**
   * 진행 중: 스피너 + 라벨 유지. `disabled` 속성 대신 `aria-disabled`로 막아 포커스가 그 자리에 남는다
   * (disabled가 되면 브라우저가 포커스를 body로 보낸다). 클릭·Enter 제출(암묵적 submit)은 막는다
   */
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, loading, disabled, children, onClick, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      className={cn(button({ variant, size }), className)}
      disabled={disabled}
      aria-disabled={loading && !disabled ? true : undefined}
      aria-busy={loading || undefined}
      onClick={(e) => {
        if (loading) {
          // type=submit이면 양식 제출도 여기서 막힌다
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
      {...rest}
    >
      {loading && <Spinner size={14} />}
      {children}
    </button>
  );
});
