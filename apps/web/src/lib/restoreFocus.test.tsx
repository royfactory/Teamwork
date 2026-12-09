import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useRestoreFocus } from './restoreFocus';

function Harness({ moveOnClose = false }: { moveOnClose?: boolean }) {
  const [open, setOpen] = useState(false);
  useRestoreFocus(open);
  return (
    <div>
      <textarea aria-label="작성기" />
      <input aria-label="다른 곳" />
      <button onClick={() => setOpen(true)}>열기</button>
      {open && (
        <div role="dialog" aria-label="빠른 전환">
          <input aria-label="찾기" autoFocus />
          <button
            onClick={() => {
              setOpen(false);
              if (moveOnClose) screen.getByRole('textbox', { name: '다른 곳' }).focus();
            }}
          >
            닫기
          </button>
        </div>
      )}
    </div>
  );
}

describe('UX 대화상자를 닫으면 포커스를 돌려준다', () => {
  it('MSG-01 SRCH-03 언마운트되며 닫혀도(포커스가 body로 가도) 열기 전 요소(작성기)로 돌아간다', () => {
    vi.useFakeTimers();
    render(<Harness />);
    const composer = screen.getByRole('textbox', { name: '작성기' });
    composer.focus();
    act(() => screen.getByRole('button', { name: '열기' }).click());
    expect(screen.getByRole('textbox', { name: '찾기' })).toHaveFocus();
    act(() => screen.getByRole('button', { name: '닫기' }).click());
    act(() => vi.runAllTimers());
    expect(composer).toHaveFocus();
    vi.useRealTimers();
  });

  it('MSG-01 닫으면서 다른 곳에 포커스가 갔으면(대화방 이동 뒤 새 작성기 등) 빼앗지 않는다', () => {
    vi.useFakeTimers();
    render(<Harness moveOnClose />);
    screen.getByRole('textbox', { name: '작성기' }).focus();
    act(() => screen.getByRole('button', { name: '열기' }).click());
    act(() => screen.getByRole('button', { name: '닫기' }).click());
    act(() => vi.runAllTimers());
    expect(screen.getByRole('textbox', { name: '다른 곳' })).toHaveFocus();
    vi.useRealTimers();
  });
});
