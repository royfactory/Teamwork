import { fireEvent, render, screen } from '@testing-library/react';
import type { UserDto } from '@weave/shared';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { UserPicker } from './UserPicker';

const u = (id: string, name: string) =>
  ({ id, name, displayName: null, title: null, email: `${id}@x` }) as UserDto;

function Host() {
  const [sel, setSel] = useState<string[]>([]);
  return (
    <UserPicker
      users={[u('a', '김지은'), u('b', '박서연'), u('c', '이민준')]}
      selected={sel}
      label="이름으로 찾기"
      onToggle={(id) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))}
    />
  );
}

describe('UserPicker (다중 선택 listbox)', () => {
  it('항목 안에 버튼이 없고, ↓/Space로 키보드만으로 고른다', () => {
    render(<Host />);
    expect(
      screen.getByRole('listbox', { name: '이름으로 찾기' }).querySelector('button'),
    ).toBeNull();
    fireEvent.keyDown(screen.getByRole('textbox', { name: '이름으로 찾기' }), { key: 'ArrowDown' });
    const first = screen.getByRole('option', { name: /김지은/ });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    const second = screen.getByRole('option', { name: /박서연/ });
    expect(second).toHaveFocus();
    fireEvent.keyDown(second, { key: ' ' });
    expect(second).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('option', { name: /이민준/ }));
    expect(screen.getByRole('option', { name: /이민준/ })).toHaveAttribute('aria-selected', 'true');
    expect(first).toHaveAttribute('aria-selected', 'false');
  });
});
