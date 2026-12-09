import { forwardRef, useId, type ReactNode, type SelectHTMLAttributes } from 'react';
import { cn } from '../cn.js';

export interface SelectOption {
  value: string;
  label: string;
  /** 보기 글자의 언어가 화면 언어와 다를 때 (예: 언어 고르기의 "English") → 스크린리더가 그 언어로 읽는다 */
  lang?: string;
}
export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  options: SelectOption[];
  hint?: ReactNode;
  /** 라벨을 화면에서는 숨기고 스크린리더에만 읽힌다 (툴바 안 정렬 선택 등) */
  hideLabel?: boolean;
}

/** 06 §5.1 Select (단일). 브라우저 기본 select 위에 토큰만 입힌다: 키보드·스크린리더 동작이 그대로 유지된다 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, options, hint, hideLabel, className, id, ...rest },
  ref,
) {
  const auto = useId();
  const selectId = id ?? auto;
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <label htmlFor={selectId} className={hideLabel ? 'sr-only' : 'text-sm font-semibold text-fg'}>
        {label}
      </label>
      <select
        ref={ref}
        id={selectId}
        aria-describedby={hint ? `${selectId}-hint` : undefined}
        className="h-9 rounded-md border border-line-strong bg-canvas px-2 text-sm text-fg focus:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus disabled:opacity-50"
        {...rest}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} lang={o.lang}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && (
        <p id={`${selectId}-hint`} className="text-xs text-fg-subtle">
          {hint}
        </p>
      )}
    </div>
  );
});
