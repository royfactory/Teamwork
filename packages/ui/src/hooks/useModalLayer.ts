import { useEffect, useRef, useState, type RefObject } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** 레이어 안에서 Tab으로 갈 수 있는 요소 (숨겨진 것 제외) */
export function focusableIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !el.closest('[inert]') && el.getClientRects().length > 0,
  );
}

/**
 * el을 뺀 나머지 화면에 `inert`를 건다: el의 조상마다 형제 요소를 inert로 만든다.
 * 이미 inert였던 요소는 건드리지 않는다. 돌려주는 함수가 원래대로 되돌린다.
 * 레이어가 열린 뒤 body에 붙는 포털(메뉴·대화상자)은 형제라도 inert가 아니다
 */
export function inertOthers(el: HTMLElement): () => void {
  const changed: HTMLElement[] = [];
  let node: HTMLElement | null = el;
  while (node && node !== document.body && node.parentElement) {
    for (const sib of node.parentElement.children) {
      if (sib === node || !(sib instanceof HTMLElement)) continue;
      if (sib.tagName === 'SCRIPT' || sib.hasAttribute('inert')) continue;
      // 화면 낭독 알림 영역은 남긴다(연결 끊김 안내 등)
      if (sib.matches('[role="alert"], [role="status"], [aria-live]')) continue;
      sib.setAttribute('inert', '');
      changed.push(sib);
    }
    node = node.parentElement;
  }
  return () => {
    for (const sib of changed) sib.removeAttribute('inert');
  };
}

export interface ModalLayerOptions {
  /** 레이어가 열려 있는지(좁은 화면에서만 오버레이라면 그 조건까지 포함) */
  active: boolean;
  /** Esc로 닫기. 없으면 Esc를 처리하지 않는다(레이어가 직접 처리할 때) */
  onEscape?: () => void;
  /** 열 때 포커스를 줄 요소. 없으면 레이어 안 첫 요소 */
  initialFocus?: RefObject<HTMLElement | null>;
  /** 닫을 때 연 요소로 포커스를 돌려줄지 (기본 true). 닫히는 렌더의 값을 쓴다 */
  restoreFocus?: boolean;
}

/**
 * 06 §4.2 / UX-04 좁은 화면 오버레이(드로어·전체 화면 시트) 공용 동작.
 * - 뒤 화면은 `inert`(포인터·Tab·낭독 모두 막힘)
 * - Tab·Shift+Tab은 레이어 안에서 돈다(포커스 트랩)
 * - Esc → onEscape (IME 조합 중에는 무시)
 * - 닫히면 열기 전 포커스로 돌아간다
 */
export function useModalLayer(ref: RefObject<HTMLElement | null>, opts: ModalLayerOptions): void {
  const { active } = opts;
  const latest = useRef(opts);
  latest.current = opts;

  useEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    const opener = document.activeElement as HTMLElement | null;
    const release = inertOthers(el);
    if (!el.contains(document.activeElement)) {
      const first = latest.current.initialFocus?.current ?? focusableIn(el)[0] ?? el;
      if (first === el && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
      first.focus();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape' && latest.current.onEscape) {
        // 레이어 위에 뜬 메뉴·대화상자가 먼저 Esc를 쓴다
        if (document.querySelector('[role="dialog"]:not([data-modal-layer]), [role="menu"]'))
          return;
        if (e.defaultPrevented) return;
        e.preventDefault();
        latest.current.onEscape();
        return;
      }
      if (e.key !== 'Tab') return;
      if (!el.contains(document.activeElement)) return;
      const items = focusableIn(el);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      release();
      if (
        (latest.current.restoreFocus ?? true) &&
        opener &&
        opener.isConnected &&
        !opener.closest('[inert]')
      )
        opener.focus();
    };
  }, [active, ref]);
}

/** CSS 미디어 쿼리 구독. SSR·테스트 환경(matchMedia 없음)이면 false */
export function useMediaQuery(query: string): boolean {
  const get = () =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false;
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return matches;
}

/** 06 §4.2 좁은 화면 기준: 768px 미만 (UX-04) */
export const NARROW_QUERY = '(max-width: 767.98px)';
