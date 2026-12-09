import { useId, type MouseEvent, type ReactNode } from 'react';

export interface SearchResultCardProps {
  /** "#배포" / "김지은" */
  channel: ReactNode;
  author: string;
  avatar?: ReactNode;
  time: string;
  timeTitle?: string;
  dateTime: string;
  /** 검색어가 강조된 본문 (@weave/editor HighlightedText) */
  body: ReactNode;
  /** 스레드 답글이면 "스레드 답글" 표시 */
  threadLabel?: string | null;
  /** 첨부 요약 등 */
  extra?: ReactNode;
  /** 원문 주소 (기준 경로 포함). 일반 클릭은 onNavigate, 수정 키·가운데 버튼은 새 탭 */
  href: string;
  onNavigate: (e: MouseEvent<HTMLAnchorElement>) => void;
}

/** 06 §5.2 SearchResultCard (SRCH-01): 대화방 · 작성자 · 시간 · 본문(검색어 bg.highlight) · 스레드 답글 여부 */
export function SearchResultCard({
  channel,
  author,
  avatar,
  time,
  timeTitle,
  dateTime,
  body,
  threadLabel,
  extra,
  href,
  onNavigate,
}: SearchResultCardProps) {
  // 링크 이름은 화면 순서대로 "대화방 · 작성자 · 시각 · 본문 · 덧붙임". 보이는 글자가 같은 순서로 이름에 들어가야 한다(WCAG 2.5.3 Label in Name, UX-06 axe)
  const id = useId();
  return (
    <a
      href={href}
      aria-labelledby={`${id}-channel ${id}-thread ${id}-author ${id}-time ${id}-body ${id}-extra`}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        onNavigate(e);
      }}
      className="flex gap-3 rounded-lg border border-line bg-canvas px-4 py-3 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    >
      {avatar && <span className="shrink-0">{avatar}</span>}
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2 text-xs text-fg-muted">
          <span id={`${id}-channel`} className="font-semibold">
            {channel}
          </span>
          {/* 부분 사이 공백: 이어 붙인 글자가 한 단어로 읽히지 않게 (보이는 글자 = 이름, WCAG 2.5.3) */}{' '}
          {threadLabel && (
            <span id={`${id}-thread`} className="rounded-sm border border-line px-1 text-fg-muted">
              {threadLabel}
            </span>
          )}
        </span>{' '}
        <span className="mt-0.5 flex items-baseline gap-2">
          <span id={`${id}-author`} className="text-sm font-bold text-fg">
            {author}
          </span>{' '}
          <time
            id={`${id}-time`}
            dateTime={dateTime}
            title={timeTitle}
            className="text-xs text-fg-subtle"
          >
            {time}
          </time>
        </span>{' '}
        <span id={`${id}-body`} className="mt-0.5 block text-sm text-fg">
          {body}
        </span>{' '}
        {extra && (
          <span id={`${id}-extra`} className="mt-1 block text-xs text-fg-muted">
            {extra}
          </span>
        )}
      </span>
    </a>
  );
}
