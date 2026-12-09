import { useEffect, useLayoutEffect, useRef } from 'react';

// UX 대화상자를 닫으면 열기 전 포커스로 돌아간다 (WCAG 2.4.3).
// 앱 셸의 대화상자는 닫히는 순간 컴포넌트째 언마운트되어(Radix가 돌려줄 곳을 잃는다) 포커스가 <body>로 갔다.
// 대화상자 밖에서 마지막으로 포커스를 받은 요소를 기억해 두고(대화상자가 포커스를 가져가는 시점과 무관하게),
// 닫힌 뒤 포커스가 body에 있을 때만 되돌린다. 닫으면서 다른 곳으로 이동해(대화방 전환 등) 새 작성기가
// 포커스를 가져갔으면 건드리지 않는다

const IN_DIALOG = '[role="dialog"], [role="alertdialog"]';

export function useRestoreFocus(open: boolean) {
  const lastOutside = useRef<HTMLElement | null>(null);
  const saved = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const remember = (e: FocusEvent) => {
      const el = e.target;
      if (el instanceof HTMLElement && el !== document.body && !el.closest(IN_DIALOG))
        lastOutside.current = el;
    };
    const a = document.activeElement;
    if (a instanceof HTMLElement && a !== document.body && !a.closest(IN_DIALOG))
      lastOutside.current = a;
    document.addEventListener('focusin', remember);
    return () => document.removeEventListener('focusin', remember);
  }, []);

  useLayoutEffect(() => {
    if (open) {
      saved.current ??= lastOutside.current;
      return;
    }
    const el = saved.current;
    saved.current = null;
    if (!el) return;
    const id = setTimeout(() => {
      const a = document.activeElement;
      if (el.isConnected && (!a || a === document.body)) el.focus({ preventScroll: true });
    }, 0);
    return () => clearTimeout(id);
  }, [open]);
}
