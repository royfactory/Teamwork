import type {
  DesktopBadgeArgs,
  DesktopCommand,
  DesktopDeepLink,
  DesktopNotificationTarget,
  DesktopLanguage,
  DesktopNotifyPermission,
  DesktopSettings,
  DesktopShowNotificationArgs,
  DesktopUpdateReady,
  UpdateDesktopSettingsArgs,
  WeaveDesktopBridge,
} from '@weave/shared';
import { create } from 'zustand';
import { BASE_PATH } from '../lib/basePath';

// 데스크톱 셸 브리지(`window.weaveDesktop`, 04 §3.2)는 이 모듈만 만진다.
// 브리지가 없으면(웹) 모든 함수가 아무것도 하지 않고, 웹은 이전과 똑같이 동작한다.

const bridge = (): WeaveDesktopBridge | null =>
  (typeof window !== 'undefined' && window.weaveDesktop) || null;

/** 데스크톱 앱 안에서 돌고 있는가 (preload가 페이지 스크립트보다 먼저 브리지를 붙인다) */
export const isDesktop = () => bridge() !== null;

/**
 * NOTI-04 데스크톱의 알림 권한은 OS가 관리한다(셸은 웹 Notification 권한을 거부한다).
 * getInfo()를 받기 전에는 denied로 보고, 받으면 focus 프레임을 다시 보낸다
 */
export const useDesktopPermission = create<{
  permission: DesktopNotifyPermission;
  /** getInfo()를 한 번이라도 받았는가 (받기 전에는 거부 안내를 띄우지 않는다) */
  known: boolean;
}>(() => ({ permission: 'denied', known: false }));

/** DESK-04 내려받은 업데이트 (있으면 "다시 시작하여 업데이트" 배너) */
export const useDesktopUpdate = create<{ ready: DesktopUpdateReady | null }>(() => ({
  ready: null,
}));

/** 셸 정보를 받아 알림 권한을 반영한다. 웹이면 null */
export async function loadDesktopInfo() {
  const b = bridge();
  if (!b) return null;
  try {
    const info = await b.getInfo();
    useDesktopPermission.setState({ permission: info.notifyPermission, known: true });
    return info;
  } catch {
    return null;
  }
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** DESK-02 OS 알림. 셸이 인자를 Zod로 다시 검증하므로 길이 한도를 미리 맞춘다. 웹이면 false */
export function showDesktopNotification(args: DesktopShowNotificationArgs): boolean {
  const b = bridge();
  if (!b) return false;
  void b
    .showNotification({
      ...args,
      tag: clip(args.tag, 100),
      title: clip(args.title, 200) || '-',
      body: clip(args.body, 200),
    })
    .catch(() => {});
  return true;
}

let lastBadge: string | null = null;
/** DESK-02·03 뱃지·트레이 점. 값이 바뀔 때만 보낸다 */
export function setDesktopBadge(args: DesktopBadgeArgs) {
  const b = bridge();
  if (!b) return;
  const key = `${args.mentionCount}:${args.hasUnread}`;
  if (key === lastBadge) return;
  lastBadge = key;
  void b.setBadge(args).catch(() => {
    lastBadge = null;
  });
}

let lastDnd: boolean | null = null;
/** DESK-03 트레이 방해금지 체크 표시. 값이 바뀔 때만 보낸다 */
export function setDesktopDnd(active: boolean) {
  const b = bridge();
  if (!b || lastDnd === active) return;
  lastDnd = active;
  void b.setDndState({ active }).catch(() => {
    lastDnd = null;
  });
}

let lastLanguage: DesktopLanguage | null = null;
/**
 * UX-07 셸 메뉴·트레이 언어. 웹 화면 언어(브라우저 따르기면 해석한 값)를 시작할 때와 바뀔 때 보낸다.
 * 이 함수가 없는 이전 셸이면 아무것도 하지 않는다(셸은 OS 언어를 유지)
 */
export function setDesktopLanguage(language: DesktopLanguage) {
  const b = bridge();
  if (!b?.setLanguage || lastLanguage === language) return;
  lastLanguage = language;
  void b.setLanguage({ language }).catch(() => {
    lastLanguage = null;
  });
}

/** 테스트용: 보낸 값 기억을 지운다 */
export function resetDesktopForTest() {
  lastBadge = null;
  lastDnd = null;
  lastLanguage = null;
  useDesktopPermission.setState({ permission: 'denied', known: false });
  useDesktopUpdate.setState({ ready: null });
}

export const getDesktopSettings = (): Promise<DesktopSettings> => {
  const b = bridge();
  return b ? b.getSettings() : Promise.reject(new Error('not desktop'));
};
export const updateDesktopSettings = (
  args: UpdateDesktopSettingsArgs,
): Promise<DesktopSettings> => {
  const b = bridge();
  return b ? b.updateSettings(args) : Promise.reject(new Error('not desktop'));
};
/** DESK-04 다시 시작하여 업데이트. 실패하면 거부된다(배너가 오류와 다시 시도를 보여준다) */
export const restartToUpdate = (): Promise<void> => {
  const b = bridge();
  return b ? b.restartToUpdate() : Promise.reject(new Error('not desktop'));
};

export interface DesktopListeners {
  onNotificationClick(target: DesktopNotificationTarget): void;
  onDeepLink(link: DesktopDeepLink): void;
  onCommand(command: DesktopCommand): void;
}

/** 셸이 보내는 신호를 구독한다. 업데이트 준비는 스토어에 둔다. 웹이면 아무것도 하지 않는다 */
export function subscribeDesktop(l: DesktopListeners): () => void {
  const b = bridge();
  if (!b) return () => {};
  const offs = [
    b.onNotificationClick((t) => l.onNotificationClick(t)),
    b.onDeepLink((d) => l.onDeepLink(d)),
    b.onCommand((c) => l.onCommand(c)),
    b.onUpdateReady((info) => useDesktopUpdate.setState({ ready: info })),
  ];
  return () => offs.forEach((off) => off());
}

// ── DESK-05 웹에서 메시지 링크로 들어왔을 때 "데스크톱 앱에서 열기" ──────────

export interface MessageLinkEntry {
  wid: string;
  channelId: string;
  messageId: string;
}

const UUID = '[0-9a-fA-F-]{36}';
const LINK_PATH = new RegExp(`^/w/(${UUID})/c/(${UUID})/?$`);

/** 주소가 메시지 링크(`/w/:wid/c/:cid?m=`)면 그 위치. 기준 경로(BASE_PATH)는 뗀다 */
export function parseMessageLinkEntry(
  pathname: string,
  search: string,
  base = BASE_PATH,
): MessageLinkEntry | null {
  if (base && !pathname.startsWith(`${base}/`)) return null;
  const m = LINK_PATH.exec(pathname.slice(base.length));
  const messageId = new URLSearchParams(search).get('m');
  if (!m || !messageId || !new RegExp(`^${UUID}$`).test(messageId)) return null;
  return {
    wid: m[1]!.toLowerCase(),
    channelId: m[2]!.toLowerCase(),
    messageId: messageId.toLowerCase(),
  };
}

/**
 * 페이지를 처음 열 때의 주소만 본다(앱 안에서 링크를 눌러 이동한 것은 제안하지 않는다).
 * `m`은 처리한 뒤 주소에서 지워지므로 모듈을 불러올 때 붙잡아 둔다
 */
const initialEntry =
  typeof window !== 'undefined' && !isDesktop()
    ? parseMessageLinkEntry(window.location.pathname, window.location.search)
    : null;
export const initialMessageLink = () => initialEntry;

const OFFER_KEY = 'weave.desktopOffer.dismissed';
export const desktopOfferDismissed = () => {
  try {
    return localStorage.getItem(OFFER_KEY) === '1';
  } catch {
    return false;
  }
};
export const dismissDesktopOffer = () => {
  try {
    localStorage.setItem(OFFER_KEY, '1');
  } catch {
    // 저장소를 쓸 수 없으면 이번 세션 동안만 숨긴다
  }
};
