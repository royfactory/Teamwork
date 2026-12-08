import type { KeyboardEvent } from 'react';

/**
 * 06 §8 / UX-06 키보드: 목록(또는 메시지 행)에 포커스가 있을 때 ↑/↓로 메시지 행(data-message-row)을 옮겨 다닌다.
 * 행에 포커스가 가면 툴바가 보이고 Tab으로 들어간다. 툴바·편집 작성기 안의 방향키는 건드리지 않는다.
 * 대화방 목록과 스레드 패널이 같이 쓴다
 */
export function handleRowNavigation(e: KeyboardEvent<HTMLElement>, list: HTMLElement): void {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  const target = e.target as HTMLElement;
  const current = target.closest<HTMLElement>('[data-message-row]');
  if (target !== list && current !== target) return;
  const rows = [...list.querySelectorAll<HTMLElement>('[data-message-row]')].sort(
    (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top,
  );
  if (rows.length === 0) return;
  e.preventDefault();
  let next: HTMLElement | undefined;
  if (current) {
    const i = rows.indexOf(current);
    next = rows[e.key === 'ArrowUp' ? Math.max(0, i - 1) : Math.min(rows.length - 1, i + 1)];
  } else {
    // 목록에서 처음 누르면 화면에 보이는 마지막(↑) 또는 첫(↓) 메시지
    const box = list.getBoundingClientRect();
    const visible = rows.filter((r) => {
      const b = r.getBoundingClientRect();
      return b.bottom > box.top && b.top < box.bottom;
    });
    next = e.key === 'ArrowUp' ? (visible.at(-1) ?? rows.at(-1)) : (visible[0] ?? rows[0]);
  }
  next?.focus();
}
