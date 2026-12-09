import { z } from 'zod';
import { DESKTOP_LIMITS } from '@weave/shared';

// DESK-01 창 크기·위치 기억 (순수 함수). 저장 파일: userData/window-state.json

export const WindowState = z.object({
  x: z.int().optional(),
  y: z.int().optional(),
  width: z.int().min(1),
  height: z.int().min(1),
  maximized: z.boolean().default(false),
  fullScreen: z.boolean().default(false),
});
export type WindowState = z.infer<typeof WindowState>;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const DEFAULT_WINDOW = { width: 1280, height: 800 } as const;

/**
 * 저장한 상태를 지금 화면 구성에 맞춘다. 모니터를 떼어내 화면 밖에 있으면 위치를 버리고(OS가 가운데 둔다)
 * 크기는 최소~작업 영역 안으로 줄인다
 */
export function restoreWindowState(saved: unknown, workAreas: readonly Rect[]): WindowState {
  const parsed = WindowState.safeParse(saved);
  const base: WindowState = parsed.success
    ? parsed.data
    : { ...DEFAULT_WINDOW, maximized: false, fullScreen: false };
  const area =
    (base.x !== undefined && base.y !== undefined
      ? workAreas.find((a) =>
          overlaps({ x: base.x!, y: base.y!, width: base.width, height: base.height }, a),
        )
      : undefined) ?? workAreas[0];
  const maxW = area?.width ?? Number.MAX_SAFE_INTEGER;
  const maxH = area?.height ?? Number.MAX_SAFE_INTEGER;
  const width = clamp(
    base.width,
    DESKTOP_LIMITS.windowMinWidth,
    Math.max(maxW, DESKTOP_LIMITS.windowMinWidth),
  );
  const height = clamp(
    base.height,
    DESKTOP_LIMITS.windowMinHeight,
    Math.max(maxH, DESKTOP_LIMITS.windowMinHeight),
  );
  const visible =
    base.x !== undefined &&
    base.y !== undefined &&
    workAreas.some((a) => visibleEnough({ x: base.x!, y: base.y!, width, height }, a));
  return {
    ...(visible ? { x: base.x, y: base.y } : {}),
    width,
    height,
    maximized: base.maximized,
    fullScreen: base.fullScreen,
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

function overlaps(r: Rect, a: Rect): boolean {
  return r.x < a.x + a.width && r.x + r.width > a.x && r.y < a.y + a.height && r.y + r.height > a.y;
}

/** 제목 표시줄을 잡을 수 있을 만큼(가로 100px, 세로 위쪽 40px) 화면 안에 있는지 */
function visibleEnough(r: Rect, a: Rect): boolean {
  const ix = Math.min(r.x + r.width, a.x + a.width) - Math.max(r.x, a.x);
  const titleTop = r.y >= a.y && r.y <= a.y + a.height - 40;
  return ix >= 100 && titleTop;
}
