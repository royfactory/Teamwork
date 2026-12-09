import type { ReactNode } from 'react';
import { cn } from '../cn.js';

export interface GridTile {
  index: number;
  width: number;
  height: number;
}

const MAX = 360;
const GAP = 4;

/**
 * 06 §5.2 ImageGrid 배치 (FILE-02): 1장은 비율을 지켜 최대 360, 2~4장은 2열 정사각 격자,
 * 5장 이상은 4칸 + 마지막 칸에 "+N". 크기를 미리 알면 그 자리를 먼저 잡아 불러온 뒤 화면이 튀지 않는다
 */
export function gridLayout(images: Array<{ width: number | null; height: number | null }>): {
  tiles: GridTile[];
  extra: number;
  columns: 1 | 2;
} {
  if (images.length === 0) return { tiles: [], extra: 0, columns: 1 };
  if (images.length === 1) {
    const { width, height } = images[0]!;
    if (!width || !height)
      return { tiles: [{ index: 0, width: MAX, height: 240 }], extra: 0, columns: 1 };
    const scale = Math.min(1, MAX / Math.max(width, height));
    return {
      tiles: [{ index: 0, width: Math.round(width * scale), height: Math.round(height * scale) }],
      extra: 0,
      columns: 1,
    };
  }
  const cell = (MAX - GAP) / 2;
  const shown = Math.min(4, images.length);
  return {
    tiles: Array.from({ length: shown }, (_, index) => ({ index, width: cell, height: cell })),
    extra: images.length - shown,
    columns: 2,
  };
}

export interface GridImage {
  key: string;
  /** 아직 서명 URL이 없거나 처리 중이면 null (자리만 잡는다) */
  src: string | null;
  name: string;
  width: number | null;
  height: number | null;
}

export interface ImageGridProps {
  images: GridImage[];
  /** "이미지 열기: a.png" */
  openLabel: string;
  /** (n, 이 칸의 파일명) => "a.png 외 이미지 3장 더 보기" */
  moreLabel: (n: number, name: string) => string;
  onOpen: (index: number) => void;
  /** 칸 안을 직접 그린다 (지연 로딩되는 서명 URL 등). 없으면 src로 그린다 */
  renderImage?: (index: number) => ReactNode;
  /** 칸 위에 겹쳐 그릴 별도 컨트롤 (GIF 재생/정지 등). 열기 버튼 밖(형제)에 놓인다 */
  renderOverlay?: (index: number) => ReactNode;
  className?: string;
}

export function ImageGrid({
  images,
  openLabel,
  moreLabel,
  onOpen,
  renderImage,
  renderOverlay,
  className,
}: ImageGridProps) {
  const { tiles, extra, columns } = gridLayout(images);
  return (
    <div
      className={cn('grid w-fit max-w-full gap-1', columns === 2 && 'grid-cols-2', className)}
      data-count={images.length}
    >
      {tiles.map((t) => {
        const img = images[t.index]!;
        const last = extra > 0 && t.index === tiles.length - 1;
        return (
          <div
            key={img.key}
            className="relative max-w-full"
            style={{ width: t.width, aspectRatio: `${t.width} / ${t.height}` }}
          >
            <button
              type="button"
              onClick={() => onOpen(t.index)}
              aria-label={last ? moreLabel(extra, img.name) : `${openLabel}: ${img.name}`}
              className="relative block size-full overflow-hidden rounded-lg border border-line bg-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              {renderImage
                ? renderImage(t.index)
                : img.src && (
                    <img
                      src={img.src}
                      alt=""
                      className={cn('size-full', columns === 2 ? 'object-cover' : 'object-contain')}
                      draggable={false}
                    />
                  )}
              {last && (
                <span
                  aria-hidden
                  className="absolute inset-0 flex items-center justify-center bg-lightbox/70 text-2xl font-bold text-fg-on-brand"
                >
                  +{extra}
                </span>
              )}
            </button>
            {renderOverlay?.(t.index)}
          </div>
        );
      })}
    </div>
  );
}
