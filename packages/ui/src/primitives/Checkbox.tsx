import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../cn.js';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: ReactNode;
}

/** 06 §5.1 Checkbox: 브라우저 기본 checkbox(키보드·스크린리더 그대로) + 토큰. 라벨을 눌러도 바뀐다 */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, className, id, ...rest },
  ref,
) {
  const auto = useId();
  const inputId = id ?? auto;
  return (
    <label
      htmlFor={inputId}
      className={cn('inline-flex items-center gap-2 text-sm text-fg', className)}
    >
      <input
        ref={ref}
        id={inputId}
        type="checkbox"
        className="size-4 rounded-sm border-line-strong accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        {...rest}
      />
      {label}
    </label>
  );
});
