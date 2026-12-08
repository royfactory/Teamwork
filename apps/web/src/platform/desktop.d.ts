// 데스크톱 셸이 preload로 노출하는 브리지 (DESK-01). M4에서 채운다
export {};
declare global {
  interface Window {
    weaveDesktop?: { version: string };
  }
}
