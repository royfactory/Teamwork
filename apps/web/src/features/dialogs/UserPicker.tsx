import type { UserDto } from '@weave/shared';
import { avatarSrc } from '../../lib/avatar';
import { Avatar, cn, TextField } from '@weave/ui';
import { Check } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { displayName } from '../../lib/names';

/**
 * 이름·표시 이름·직함으로 사람을 찾아 고른다.
 * WAI-ARIA 다중 선택 listbox: 항목(option) 자체가 포커스를 받는다(안에 버튼을 두지 않는다).
 * Tab 한 번으로 목록에 들어와 ↑/↓/Home/End로 옮기고 Space·Enter로 고른다. 클릭해도 고른다
 */
export function UserPicker({
  users,
  selected,
  onToggle,
  label,
  exclude = [],
}: {
  users: UserDto[];
  selected: string[];
  onToggle: (id: string) => void;
  label: string;
  exclude?: string[];
}) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const id = useId();
  const term = q.trim().toLowerCase();
  const list = users
    .filter((u) => !exclude.includes(u.id))
    .filter(
      (u) =>
        !term ||
        [u.name, u.displayName ?? '', u.title ?? '', u.email].some((s) =>
          s.toLowerCase().includes(term),
        ),
    )
    .slice(0, 50);
  const current = Math.min(active, Math.max(0, list.length - 1));

  const move = (i: number) => {
    const next = Math.max(0, Math.min(list.length - 1, i));
    setActive(next);
    listRef.current?.querySelectorAll<HTMLElement>('[role="option"]')[next]?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLLIElement>, i: number, userId: string) => {
    if (e.key === 'ArrowDown') move(i + 1);
    else if (e.key === 'ArrowUp') move(i - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(list.length - 1);
    else if (e.key === ' ' || e.key === 'Enter') onToggle(userId);
    else return;
    e.preventDefault();
  };

  return (
    <div>
      <TextField
        label={label}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && list.length) {
            e.preventDefault();
            move(0);
          }
        }}
        autoFocus
      />
      <ul
        ref={listRef}
        id={`${id}-list`}
        className="mt-2 max-h-72 overflow-y-auto"
        role="listbox"
        aria-multiselectable="true"
        aria-label={label}
      >
        {list.map((u, i) => {
          const on = selected.includes(u.id);
          return (
            <li
              key={u.id}
              role="option"
              aria-selected={on}
              tabIndex={i === current ? 0 : -1}
              onClick={() => {
                setActive(i);
                onToggle(u.id);
              }}
              onKeyDown={(e) => onKeyDown(e, i, u.id)}
              className={cn(
                'flex w-full cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
                on && 'bg-mention',
              )}
            >
              <Avatar userId={u.id} name={u.name} src={avatarSrc(u, 24)} size={24} />
              <span className="font-semibold text-fg">{displayName(u)}</span>
              <span className="truncate text-xs text-fg-muted">{u.title}</span>
              {on && <Check size={14} aria-hidden className="ml-auto text-fg-link" />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
