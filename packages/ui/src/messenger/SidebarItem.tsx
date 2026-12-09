import { BellOff, Pencil } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { cn } from '../cn.js';
import { Badge } from '../primitives/Badge.js';

export interface SidebarItemProps {
  icon: ReactNode;
  label: string;
  href: string;
  active?: boolean;
  unread?: boolean;
  muted?: boolean;
  mentionCount?: number;
  mentionLabel: string;
  /** mention(빨강, 기본) / count(ink-600: 스레드·Activity처럼 멘션이 아닌 수) */
  badgeVariant?: 'mention' | 'count';
  /** 멘션 수를 모르는 안 읽음(DM 등): 숫자 대신 점 (06 §5.1 Badge dot) */
  unreadDot?: boolean;
  /** 안 읽음 상태를 스크린리더에도 알린다 (굵기는 보이지 않으므로) */
  unreadLabel?: string;
  /** MSG-10 임시 저장이 있으면 ✏️ (스크린리더 문구) */
  draftLabel?: string;
  /** PRES-03 DM 상대 상태 이모지 */
  statusEmoji?: ReactNode;
  /** 음소거 표시(종 아이콘)의 스크린리더 문구. 음소거를 색만으로 구분하지 않는다 */
  mutedLabel?: string;
  onNavigate?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}

/**
 * 06 §5.2 SidebarItem — 상태: default / unread(흰색 700) / active(CI 블루 + 흰 막대 3px) / muted.
 * 색만으로 구분하지 않도록 unread는 굵기, active는 막대를 함께 쓴다.
 */
export function SidebarItem({
  icon,
  label,
  href,
  active,
  unread,
  muted,
  mentionCount = 0,
  mentionLabel,
  unreadDot,
  badgeVariant = 'mention',
  unreadLabel,
  mutedLabel,
  draftLabel,
  statusEmoji,
  onNavigate,
}: SidebarItemProps) {
  // CH-08 음소거한 대화방은 멘션이 아니면 굵게 하지 않는다 → 멘션이 있으면 굵게
  const bold = !!unread && (!muted || mentionCount > 0);
  const unreadId = useId();
  // 안 읽음은 이름이 아니라 설명(aria-describedby)으로 알린다: 이름이 안 읽음 여부에 따라 바뀌지 않게
  return (
    <a
      href={href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      aria-describedby={
        [bold && unreadLabel ? unreadId : null, draftLabel ? `${unreadId}-draft` : null]
          .filter(Boolean)
          .join(' ') || undefined
      }
      data-unread={bold ? 'true' : 'false'}
      className={cn(
        'relative flex h-7 items-center gap-2 rounded-md px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-fg-on-brand',
        active
          ? 'bg-sidebar-active text-fg-on-brand before:absolute before:top-1 before:bottom-1 before:left-0 before:w-[3px] before:rounded-full before:bg-fg-on-brand'
          : 'hover:bg-sidebar-hover',
        !active &&
          (bold
            ? 'font-bold text-fg-on-brand'
            : muted
              ? 'text-fg-sidebar-muted'
              : 'text-fg-sidebar'),
        active && 'font-bold',
      )}
    >
      {/* 아이콘(svg)만 흐리게. 아바타 이니셜까지 흐리면 대비가 4.5:1 아래로 떨어진다 (UX-06 axe) */}
      <span className="flex size-4 shrink-0 items-center justify-center [&>svg]:opacity-80">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {statusEmoji && (
        <span aria-hidden className="shrink-0 text-xs leading-none">
          {statusEmoji}
        </span>
      )}
      {draftLabel && (
        <span className="flex shrink-0 opacity-80">
          <Pencil size={12} aria-hidden />
          {/* 이름이 아니라 설명으로 알린다 (이름은 임시 저장 여부에 따라 바뀌지 않게) */}
          <span id={`${unreadId}-draft`} hidden>
            {draftLabel}
          </span>
        </span>
      )}
      {muted && mutedLabel && (
        <span className="flex shrink-0 opacity-80">
          <BellOff size={13} aria-hidden />
          <span className="sr-only">{` ${mutedLabel}`}</span>
        </span>
      )}
      {bold && unreadLabel && (
        <span id={unreadId} hidden>
          {unreadLabel}
        </span>
      )}
      {mentionCount > 0 ? (
        <Badge
          count={mentionCount}
          label={mentionLabel}
          variant={badgeVariant}
          className={
            active || badgeVariant === 'count' ? 'rounded-full ring-1 ring-fg-on-brand' : undefined
          }
        />
      ) : (
        unreadDot && bold && <Badge variant="dot" />
      )}
    </a>
  );
}
