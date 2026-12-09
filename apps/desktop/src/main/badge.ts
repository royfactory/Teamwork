import { DESKTOP_LIMITS, type DesktopBadgeArgs, type NotificationKind } from '@weave/shared';

// DESK-02 뱃지·주의 끌기 규칙 (순수 함수)

/** 독·작업표시줄 뱃지 글자. 0이면 빈 문자열(뱃지 없음), 99를 넘으면 "99+" */
export function badgeText(mentionCount: number): string {
  if (!Number.isFinite(mentionCount) || mentionCount <= 0) return '';
  const n = Math.floor(mentionCount);
  return n > DESKTOP_LIMITS.badgeMaxCount ? `${DESKTOP_LIMITS.badgeMaxCount}+` : String(n);
}

export interface TrayState {
  /** 트레이 아이콘에 점을 찍을지 (멘션 또는 안 읽은 메시지) */
  unreadDot: boolean;
  /** 트레이 툴팁에 붙일 멘션 수 글자 */
  mentionText: string;
}

export function trayState(b: DesktopBadgeArgs): TrayState {
  return { unreadDot: b.mentionCount > 0 || b.hasUnread, mentionText: badgeText(b.mentionCount) };
}

/** 주의를 끌 알림 종류: 나를 향한 것(DM, 멘션). 키워드·채널 전체 메시지는 OS 알림만 */
const ATTENTION_KINDS: ReadonlySet<NotificationKind> = new Set(['dm', 'mention']);

/** 멘션이 오면 창에 포커스가 없을 때 작업표시줄 깜빡임·독 튀기기 (설정으로 끔) */
export function shouldRequestAttention(o: {
  kind: NotificationKind;
  windowFocused: boolean;
  flashOnMention: boolean;
}): boolean {
  return o.flashOnMention && !o.windowFocused && ATTENTION_KINDS.has(o.kind);
}
