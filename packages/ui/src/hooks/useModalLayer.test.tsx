import { fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useModalLayer } from './useModalLayer.js';

function Harness({ onEscape }: { onEscape?: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useModalLayer(ref, {
    active: open,
    onEscape: () => {
      onEscape?.();
      setOpen(false);
    },
  });
  return (
    <div>
      <main data-testid="behind">
        <button onClick={() => setOpen(true)}>열기</button>
      </main>
      {open && (
        <div ref={ref} role="dialog" aria-label="드로어" data-modal-layer="">
          <button>첫째</button>
          <button>둘째</button>
        </div>
      )}
      <p role="status">알림</p>
    </div>
  );
}

// jsdom은 레이아웃이 없어 getClientRects가 비어 있다 → 보이는 것으로 친다
Object.defineProperty(HTMLElement.prototype, 'getClientRects', {
  configurable: true,
  value: () => [{}],
});

describe('UX-04 useModalLayer (좁은 화면 오버레이)', () => {
  it('열면 뒤 화면이 inert가 되고 첫 요소에 포커스, Esc로 닫으면 inert가 풀리고 연 버튼으로 돌아온다', () => {
    const onEscape = vi.fn();
    render(<Harness onEscape={onEscape} />);
    const opener = screen.getByRole('button', { name: '열기' });
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByTestId('behind')).toHaveAttribute('inert');
    // 낭독 영역은 막지 않는다
    expect(screen.getByText('알림')).not.toHaveAttribute('inert');
    expect(screen.getByRole('button', { name: '첫째' })).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onEscape).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('behind')).not.toHaveAttribute('inert');
    expect(opener).toHaveFocus();
  });

  it('Tab·Shift+Tab은 레이어 안에서 돈다', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '열기' }));
    const first = screen.getByRole('button', { name: '첫째' });
    const second = screen.getByRole('button', { name: '둘째' });
    second.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(second).toHaveFocus();
  });

  it('IME 조합 중 Esc는 닫지 않는다', () => {
    const onEscape = vi.fn();
    render(<Harness onEscape={onEscape} />);
    fireEvent.click(screen.getByRole('button', { name: '열기' }));
    fireEvent.keyDown(document, { key: 'Escape', isComposing: true });
    expect(onEscape).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
