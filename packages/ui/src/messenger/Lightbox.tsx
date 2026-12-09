import * as D from '@radix-ui/react-dialog';
import { ChevronLeft, ChevronRight, Download, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../cn.js';

export interface LightboxItem {
  key: string;
  name: string;
  /** 큰 이미지 (thumb_1440 또는 원본). 없으면 불러오는 중 */
  src: string | null;
  downloadHref: string | null;
}

export interface LightboxLabels {
  title: string;
  close: string;
  prev: string;
  next: string;
  /** (지금 배율 %) => "확대 (지금 150%)" */
  zoomIn: (percent: number) => string;
  zoomOut: (percent: number) => string;
  /** (배율 %) => "150%로 확대했습니다" (polite) */
  zoomed: (percent: number) => string;
  /** 확대 중 스크롤 영역 이름 ("확대한 이미지. 방향키로 움직입니다") */
  pan: string;
  download: string;
  /** (현재, 전체) => "2 / 5" */
  counter: (n: number, total: number) => string;
  loading: string;
}

export interface LightboxProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: LightboxItem[];
  index: number;
  onIndexChange: (index: number) => void;
  labels: LightboxLabels;
  /** 머리줄 추가 동작 (첨부 삭제 등). `lightboxButton` 클래스로 그린다 */
  actions?: ReactNode;
}

/** 화면에 맞춘 크기(100%)에 곱하는 배율 */
export const LIGHTBOX_ZOOMS = [1, 1.5, 2, 3] as const;

export const lightboxButton =
  'inline-flex size-9 items-center justify-center rounded-md text-fg-on-brand hover:bg-lightbox-hover aria-disabled:opacity-40 aria-disabled:hover:bg-transparent disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg-on-brand';

/** 화면(box)에 맞춘 크기: 원본보다 키우지 않는다 */
export function fitSize(
  natural: { w: number; h: number },
  box: { w: number; h: number },
): { w: number; h: number } {
  const s = Math.min(1, box.w / natural.w, box.h / natural.h);
  return { w: Math.round(natural.w * s), h: Math.round(natural.h * s) };
}

/**
 * 06 §5.2 Lightbox (FILE-02): ink-950 92% 배경.
 * - 확대는 transform이 아니라 실제 width/height(맞춘 크기 × 배율)로 바꿔 스크롤로 모든 가장자리에 닿는다
 * - 확대 중에는 스크롤 영역(tabIndex 0)이 방향키를 쓰고, 이미지 이동은 PageUp/PageDown·버튼
 * - 확대하지 않았으면 ←/→로도 이동. +/− 확대·축소, Esc 닫기, 닫으면 연 썸네일로 포커스 복귀(Radix)
 * - 첫·마지막에서 이전/다음은 aria-disabled(포커스를 잃지 않는다)
 */
export function Lightbox({
  open,
  onOpenChange,
  items,
  index,
  onIndexChange,
  labels,
  actions,
}: LightboxProps) {
  const [zoom, setZoom] = useState(0);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 800, h: 600 });
  const [said, setSaid] = useState('');
  const area = useRef<HTMLDivElement>(null);
  // 연 썸네일. Radix Dialog는 Trigger가 없으면 닫을 때 포커스를 body로 보낸다 → 직접 돌려준다
  const opener = useRef<HTMLElement | null>(
    typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null,
  );
  useEffect(() => {
    const active =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    if (open && active && !active.closest('[role="dialog"]')) opener.current = active;
  }, [open]);
  const item = items[index];
  const total = items.length;
  useEffect(() => {
    setZoom(0);
    setNatural(null);
  }, [index, open]);
  // 넘길 때 "파일명, 2 / 5"를 읽는다
  useEffect(() => {
    if (open && item && total > 1) setSaid(`${item.name}, ${labels.counter(index + 1, total)}`);
  }, [index, open]);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth - 48, h: el.clientHeight - 48 });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  const go = (d: number) => {
    const n = index + d;
    if (n >= 0 && n < total) onIndexChange(n);
  };
  const zoomTo = (z: number) => {
    const next = Math.max(0, Math.min(LIGHTBOX_ZOOMS.length - 1, z));
    if (next === zoom) return;
    setZoom(next);
    setSaid(labels.zoomed(Math.round(LIGHTBOX_ZOOMS[next]! * 100)));
    // 확대하면 스크롤 영역으로 포커스를 옮겨 방향키로 움직이게 한다
    if (next > 0) requestAnimationFrame(() => area.current?.focus());
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'PageDown') go(1);
    else if (e.key === 'PageUp') go(-1);
    else if (zoom === 0 && e.key === 'ArrowRight') go(1);
    else if (zoom === 0 && e.key === 'ArrowLeft') go(-1);
    else if (e.key === '+' || e.key === '=') zoomTo(zoom + 1);
    else if (e.key === '-') zoomTo(zoom - 1);
    else return; // 확대 중 방향키는 스크롤 영역의 기본 동작(스크롤)
    e.preventDefault();
  };
  const pct = Math.round(LIGHTBOX_ZOOMS[zoom]! * 100);
  const fit = natural ? fitSize(natural, box) : null;
  const size =
    fit && zoom > 0
      ? { width: fit.w * LIGHTBOX_ZOOMS[zoom]!, height: fit.h * LIGHTBOX_ZOOMS[zoom]! }
      : fit
        ? { width: fit.w, height: fit.h }
        : undefined;
  const atStart = index === 0;
  const atEnd = index === total - 1;

  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        {/* 라이트박스 위에 뜨는 확인 대화상자(z-50)가 위에 오도록 z-40 */}
        <D.Overlay className="fixed inset-0 z-40 bg-lightbox/92" />
        <D.Content
          aria-describedby={undefined}
          onKeyDown={onKey}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (opener.current?.isConnected) opener.current.focus();
          }}
          className="fixed inset-0 z-40 flex flex-col text-fg-on-brand focus:outline-none"
        >
          <p className="sr-only" aria-live="polite" aria-atomic="true">
            {said}
          </p>
          <div className="flex items-center gap-2 px-4 py-3">
            <D.Title className="min-w-0 flex-1 truncate text-sm font-semibold">
              <span className="sr-only">{labels.title}: </span>
              {item?.name}
              {total > 1 && (
                <span className="ml-2 font-normal">{labels.counter(index + 1, total)}</span>
              )}
            </D.Title>
            <button
              type="button"
              className={lightboxButton}
              aria-label={labels.zoomOut(pct)}
              title={labels.zoomOut(pct)}
              disabled={zoom === 0}
              onClick={() => zoomTo(zoom - 1)}
            >
              <ZoomOut size={18} aria-hidden />
            </button>
            <span className="w-12 text-center text-xs tabular-nums" aria-hidden>
              {pct}%
            </span>
            <button
              type="button"
              className={lightboxButton}
              aria-label={labels.zoomIn(pct)}
              title={labels.zoomIn(pct)}
              disabled={zoom === LIGHTBOX_ZOOMS.length - 1 || !natural}
              onClick={() => zoomTo(zoom + 1)}
            >
              <ZoomIn size={18} aria-hidden />
            </button>
            {item?.downloadHref && (
              <a
                href={item.downloadHref}
                download={item.name}
                className={lightboxButton}
                aria-label={labels.download}
                title={labels.download}
              >
                <Download size={18} aria-hidden />
              </a>
            )}
            {actions}
            <D.Close className={lightboxButton} aria-label={labels.close} title={labels.close}>
              <X size={20} aria-hidden />
            </D.Close>
          </div>
          <div className="relative flex min-h-0 flex-1">
            {total > 1 && (
              <button
                type="button"
                className={cn(
                  lightboxButton,
                  'absolute top-1/2 left-4 z-10 size-11 -translate-y-1/2 bg-lightbox',
                )}
                aria-label={labels.prev}
                title={labels.prev}
                aria-disabled={atStart || undefined}
                onClick={() => !atStart && go(-1)}
              >
                <ChevronLeft size={24} aria-hidden />
              </button>
            )}
            <div
              ref={area}
              data-zoomed={zoom > 0 ? 'true' : undefined}
              {...(zoom > 0 ? { tabIndex: 0, role: 'region', 'aria-label': labels.pan } : {})}
              // 가운데 정렬은 auto margin으로: 넘치면 0이 되어 왼쪽·위 가장자리도 스크롤로 닿는다
              className="flex size-full overflow-auto p-6 focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-fg-on-brand"
            >
              {item?.src ? (
                <img
                  key={item.key}
                  src={item.src}
                  alt={item.name}
                  draggable={false}
                  onLoad={(e) =>
                    setNatural({
                      w: e.currentTarget.naturalWidth || 1,
                      h: e.currentTarget.naturalHeight || 1,
                    })
                  }
                  className="m-auto block max-w-none shrink-0"
                  style={size ?? { maxWidth: '100%', maxHeight: '100%' }}
                />
              ) : (
                <span className="m-auto text-sm">{labels.loading}</span>
              )}
            </div>
            {total > 1 && (
              <button
                type="button"
                className={cn(
                  lightboxButton,
                  'absolute top-1/2 right-4 z-10 size-11 -translate-y-1/2 bg-lightbox',
                )}
                aria-label={labels.next}
                title={labels.next}
                aria-disabled={atEnd || undefined}
                onClick={() => !atEnd && go(1)}
              >
                <ChevronRight size={24} aria-hidden />
              </button>
            )}
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
