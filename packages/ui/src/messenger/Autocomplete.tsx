import { useEffect, useRef, type ReactNode } from 'react';
import { cn } from '../cn.js';

export interface AutocompleteItem {
  id: string;
  label: string;
  description?: string | null;
  icon?: ReactNode;
  /** 오른쪽 작은 표시 (예: "멤버 아님") */
  hint?: string | null;
}

export interface AutocompleteProps {
  /** 목록 id. 입력창의 aria-controls·aria-activedescendant가 가리킨다 (항목 id = `${id}-${i}`) */
  id: string;
  /** 목록의 접근 가능한 이름 (예: "사람 제안") */
  label: string;
  items: AutocompleteItem[];
  activeIndex: number;
  onPick: (index: number) => void;
  onHover?: (index: number) => void;
  /** 커서 위치(화면 좌표). 입력창이 화면 아래쪽에 있으면 위로 띄운다 */
  anchor: { left: number; top: number; bottom: number } | null;
  /** 결과가 없을 때 문구. 없으면 아무것도 그리지 않는다 */
  emptyLabel?: string;
  /** 스크린리더에 한 번 알리는 결과 수 (예: "제안 3개") */
  countLabel?: string;
}

/**
 * 06 §5.2 Autocomplete: `@` 사람, `#` 채널, `:` 이모지, 최대 8개.
 * 현재 항목은 bg.mention + 왼쪽 막대(색만으로 구분하지 않는다).
 * 키보드(↑/↓/Enter/Tab/Esc)는 입력창이 처리한다(포커스는 입력창에 남는다)
 */
export function Autocomplete({
  id,
  label,
  items,
  activeIndex,
  onPick,
  onHover,
  anchor,
  emptyLabel,
  countLabel,
}: AutocompleteProps) {
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex]);
  if (!anchor || (items.length === 0 && !emptyLabel)) return null;
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight;
  const above = anchor.top > vh / 2;
  const style = above
    ? { left: anchor.left, bottom: vh - anchor.top + 4 }
    : { left: anchor.left, top: anchor.bottom + 4 };
  return (
    <div
      className="fixed z-50 w-72 rounded-lg border border-line bg-canvas p-1 text-fg shadow-md"
      style={style}
      onMouseDown={(e) => e.preventDefault()}
    >
      <p className="sr-only" aria-live="polite">
        {countLabel}
      </p>
      {items.length === 0 ? (
        // 결과 없음은 목록 항목(option)이 아니다
        <p className="px-2 py-1.5 text-sm text-fg-muted">{emptyLabel}</p>
      ) : (
        <ul
          ref={ref}
          id={id}
          role="listbox"
          aria-label={label}
          className="max-h-72 overflow-y-auto"
        >
          {items.slice(0, 8).map((it, i) => (
            <li
              key={it.id}
              id={`${id}-${i}`}
              data-index={i}
              role="option"
              aria-selected={i === activeIndex}
              onClick={() => onPick(i)}
              onMouseEnter={() => onHover?.(i)}
              className={cn(
                'relative flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm',
                i === activeIndex &&
                  'bg-mention before:absolute before:inset-y-1 before:left-0 before:w-[3px] before:rounded-full before:bg-mention-bar',
              )}
            >
              {it.icon && (
                <span className="flex size-5 shrink-0 items-center justify-center">{it.icon}</span>
              )}
              <span className="truncate font-semibold">{it.label}</span>
              {it.description && (
                <span className="truncate text-xs text-fg-muted">{it.description}</span>
              )}
              {it.hint && (
                <span className="ml-auto shrink-0 text-xs text-fg-subtle">{it.hint}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
