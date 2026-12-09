// DESK-01 장치 접근(Bluetooth·HID·Serial·USB)은 언제나 거부한다. 메신저에는 필요 없다

interface Cancelable {
  preventDefault(): void;
}
type Listener = (e: Cancelable, ...args: unknown[]) => void;
/** Electron Session·WebContents (이벤트마다 오버로드가 달라 이름만 맞춘다) */
interface Emitter {
  on: (event: never, listener: never) => unknown;
}
const on = (em: Emitter | undefined, event: string, l: Listener) =>
  (em?.on as unknown as ((e: string, l: Listener) => unknown) | undefined)?.call(em, event, l);

/**
 * 선택 대화상자 요청을 모두 취소한다. Electron의 "취소"는 HID·USB는 인자 없이, Serial·Bluetooth는 빈 문자열로 콜백을 부르는 것이다
 */
export function denyDeviceSelection(target: { session?: Emitter; webContents?: Emitter }): void {
  const cancel =
    (callbackIndex: number, emptyString: boolean) =>
    (e: Cancelable, ...args: unknown[]) => {
      e.preventDefault();
      const cb = args[callbackIndex] as ((id?: string) => void) | undefined;
      if (emptyString) cb?.('');
      else cb?.();
    };
  // session: select-hid-device(event, details, cb) · select-serial-port(event, ports, webContents, cb) · select-usb-device(event, details, cb)
  on(target.session, 'select-hid-device', cancel(1, false));
  on(target.session, 'select-serial-port', cancel(2, true));
  on(target.session, 'select-usb-device', cancel(1, false));
  // webContents: select-bluetooth-device(event, devices, cb)
  on(target.webContents, 'select-bluetooth-device', cancel(1, true));
}

/** setDevicePermissionHandler / setPermissionCheckHandler 장치 항목 */
export const denyDevicePermission = (): boolean => false;
