import type { WeaveDesktopBridge } from '@weave/shared';

declare global {
  interface Window {
    weaveDesktop?: WeaveDesktopBridge;
  }
}
