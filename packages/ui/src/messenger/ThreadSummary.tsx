import { ChevronRight } from 'lucide-react';
import { Avatar } from '../primitives/Avatar.js';

export interface ThreadSummaryProps {
  participants: Array<{ userId: string; name: string; avatarUrl?: string | null }>;
  /** "답글 3개" */
  replyLabel: string;
  /** "마지막 답글 5분 전" */
  lastReplyLabel?: string | null;
  /** 호버·포커스 시 "스레드 보기 →" */
  viewLabel: string;
  /** 안 읽은 답글이 있으면 굵게 + 점 (색만으로 구분하지 않는다) */
  unread?: boolean;
  /** 안 읽음 스크린리더 문구 */
  unreadLabel?: string;
  onOpen: () => void;
}

/** 06 §5.2 ThreadSummary: 참여자 아바타 20 × 최대 5 · "답글 N개"(link 700) · 마지막 답글 시각 · 호버 시 "스레드 보기 →" */
export function ThreadSummary({
  participants,
  replyLabel,
  lastReplyLabel,
  viewLabel,
  unread,
  unreadLabel,
  onOpen,
}: ThreadSummaryProps) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group/thread mt-1 inline-flex max-w-full items-center gap-2 rounded-md border border-transparent px-1 py-0.5 text-left text-xs hover:border-line hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    >
      <span className="flex -space-x-1" aria-hidden>
        {participants.slice(0, 5).map((p) => (
          <Avatar
            key={p.userId}
            userId={p.userId}
            name={p.name}
            src={p.avatarUrl ?? null}
            size={20}
            className="ring-2 ring-canvas"
          />
        ))}
      </span>
      <span
        className={
          unread ? 'font-bold text-fg-link underline underline-offset-2' : 'font-bold text-fg-link'
        }
      >
        {replyLabel}
      </span>
      {unread && <span aria-hidden className="size-1.5 rounded-full bg-mention-bar" />}
      {unread && unreadLabel && <span className="sr-only">{unreadLabel}</span>}
      {lastReplyLabel && (
        // 호버·포커스 때는 "스레드 보기"로 바꿔 보이지만, 스크린리더에는 계속 읽힌다 (display:none 아님)
        <span className="truncate text-fg-subtle group-hover/thread:sr-only group-focus-visible/thread:sr-only">
          {lastReplyLabel}
        </span>
      )}
      <span
        aria-hidden
        className="hidden items-center text-fg-muted group-hover/thread:inline-flex group-focus-visible/thread:inline-flex"
      >
        {viewLabel}
        <ChevronRight size={12} aria-hidden />
      </span>
    </button>
  );
}
