// 데스크톱 셸이 preload로 노출하는 브리지 (DESK-01). 계약은 @weave/shared desktop/bridge.ts
import type { WeaveDesktopBridge } from '@weave/shared';

export {};
declare global {
  interface Window {
    weaveDesktop?: WeaveDesktopBridge;
  }
}
