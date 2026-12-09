import { parseDesktopDeepLink, type DesktopDeepLink } from '@weave/shared';

// 창 닫기, 실행 인자, 딥링크 대기열, 업데이트 주기 (순수 로직, DESK-03·04·05)

/** DESK-03 창 닫기: 트레이에 남기(숨김) 또는 앱 종료 */
export function decideClose(o: { quitting: boolean; closeToTray: boolean }): 'hide' | 'close' {
  return !o.quitting && o.closeToTray ? 'hide' : 'close';
}

/** 자동 실행으로 켜졌으면 창을 띄우지 않고 트레이에서 시작한다 */
export const HIDDEN_ARG = '--hidden';

/**
 * Windows·Linux는 딥링크를 실행 인자로 넘긴다(앱이 꺼져 있을 때, 두 번째 인스턴스).
 * 인자 중 스킴으로 시작하는 마지막 것을 쓴다
 */
export function deepLinkFromArgv(argv: readonly string[]): DesktopDeepLink | null {
  for (let i = argv.length - 1; i >= 0; i--) {
    const a = argv[i]!;
    if (a.toLowerCase().startsWith('saeaweave:')) return parseDesktopDeepLink(a);
  }
  return null;
}

/**
 * 딥링크는 웹 앱이 구독하기 전에 올 수 있다(앱이 꺼져 있을 때). 구독 전이면 마지막 하나를 보관하고,
 * 웹이 구독(take)하면 넘긴 뒤부터는 바로 보낸다. 페이지를 다시 읽으면 reset()으로 구독 전 상태로 돌린다
 */
export class DeepLinkQueue {
  private pending: DesktopDeepLink | null = null;
  private subscribed = false;

  constructor(private readonly deliver: (l: DesktopDeepLink) => void) {}

  push(link: DesktopDeepLink): void {
    if (this.subscribed) this.deliver(link);
    else this.pending = link;
  }

  /** 웹이 onDeepLink를 등록할 때 (takeDeepLink IPC) */
  take(): DesktopDeepLink | null {
    this.subscribed = true;
    const p = this.pending;
    this.pending = null;
    return p;
  }

  reset(): void {
    this.subscribed = false;
  }
}

/** DESK-04 시작할 때 한 번, 이후 intervalMs마다 check를 부른다. 멈추는 함수를 돌려준다 */
export function scheduleUpdateChecks(
  check: () => void,
  intervalMs: number,
  timers: {
    setInterval: (fn: () => void, ms: number) => unknown;
    clearInterval: (h: unknown) => void;
  } = {
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
  },
): () => void {
  check();
  const h = timers.setInterval(check, intervalMs);
  return () => timers.clearInterval(h);
}

/**
 * DESK-04 자동 업데이트를 켤지: 설치된 앱 + Windows·macOS(서명 검증이 되는 곳) + https 피드
 * (Linux AppImage 업데이트는 서명을 확인하지 않는다)
 */
export function updatesEnabled(o: {
  packaged: boolean;
  platform: NodeJS.Platform;
  feedUrl: string | null;
}): boolean {
  if (!o.packaged || !o.feedUrl || !(o.platform === 'win32' || o.platform === 'darwin'))
    return false;
  try {
    return new URL(o.feedUrl).protocol === 'https:';
  } catch {
    return false;
  }
}
