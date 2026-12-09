import { useSyncExternalStore } from 'react';
import type { FileDto, FileVariant } from '@weave/shared';

// FILE-02 어떤 크기의 이미지를 받을지 정한다 (thumbSizes에 있는 것만, 없으면 원본)

export const isImage = (f: FileDto) => f.previewKind === 'image' && !f.attachmentOnly;

/** 화면 크기(css px)에 맞는 썸네일. 고해상도 화면을 생각해 2배를 고른다 */
export function thumbVariant(f: FileDto, cssPx: number): FileVariant {
  const want = cssPx * 2;
  const sizes = [...f.thumbSizes].sort((a, b) => a - b);
  const fit = sizes.find((s) => s >= want) ?? sizes[sizes.length - 1];
  return fit ? (`thumb_${fit}` as FileVariant) : 'original';
}

/** GIF는 재생 중이면 원본(움직임), 멈추면 정지 썸네일 */
export function gridVariant(f: FileDto, cssPx: number, playing: boolean): FileVariant {
  if (f.mime === 'image/gif' && playing) return 'original';
  return thumbVariant(f, cssPx);
}

/** 라이트박스: 가장 큰 썸네일, 없으면 원본 (GIF는 움직임 줄이기가 아니면 원본) */
export function lightboxVariant(f: FileDto, reducedMotion: boolean): FileVariant {
  if (f.mime === 'image/gif' && !reducedMotion) return 'original';
  return f.thumbSizes.includes(1440) ? 'thumb_1440' : 'original';
}

const QUERY = '(prefers-reduced-motion: reduce)';
export const prefersReducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia(QUERY).matches;

function subscribe(cb: () => void) {
  if (typeof matchMedia !== 'function') return () => {};
  const m = matchMedia(QUERY);
  m.addEventListener?.('change', cb);
  return () => m.removeEventListener?.('change', cb);
}
/** 움직임 줄이기 설정을 구독한다 (설정을 바꾸면 GIF가 바로 멈춘다) */
export const useReducedMotion = () =>
  useSyncExternalStore(subscribe, prefersReducedMotion, () => false);

export const isGif = (f: FileDto) => f.mime === 'image/gif';
