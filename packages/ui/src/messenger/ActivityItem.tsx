import type { ReactNode } from 'react';
import { cn } from '../cn.js';

export interface ActivityItemProps {
  /** 종류 아이콘 (멘션 @, 리액션 이모지, 답글 말풍선) */
  icon: ReactNode;
  /** "김지은님이 회의록에 리액션을 남겼습니다" 같은 요약 */
  title: ReactNode;
  /** 원문 미리보기 */
  preview: ReactNode;
  /** "#general · 오후 3:20" */
  meta: string;
  unread: boolean;
  unreadLabel: string;
  onOpen: () => void;
}

/** 06 §5.2 ActivityItem: 종류 아이콘 · 행위자 · 요약 · 대화방 · 시간 · 안 읽음 점(+ 굵게, 색만으로 구분하지 않는다) */
export function ActivityItem({
  icon,
  title,
  preview,
  meta,
  unread,
  unreadLabel,
  onOpen,
}: ActivityItemProps) {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-unread={unread ? 'true' : 'false'}
      className={cn(
        'flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
        unread && 'bg-mention',
      )}
    >
      <span
        className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-subtle text-fg-muted"
        aria-hidden
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block text-sm text-fg', unread && 'font-bold')}>{title}</span>
        <span className="block truncate text-sm text-fg-muted">{preview}</span>
        <span className="block text-xs text-fg-subtle">{meta}</span>
      </span>
      {unread && (
        <span className="mt-2 flex items-center">
          <span aria-hidden className="size-2 rounded-full bg-mention-bar" />
          <span className="sr-only">{unreadLabel}</span>
        </span>
      )}
    </button>
  );
}
