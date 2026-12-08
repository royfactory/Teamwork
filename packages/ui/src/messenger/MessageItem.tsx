import { useId, type ReactNode } from 'react';
import { cn } from '../cn.js';
import { Avatar } from '../primitives/Avatar.js';
import { Tooltip } from '../primitives/Tooltip.js';

export interface MessageItemProps {
  userId: string;
  authorName: string;
  avatarUrl?: string | null;
  /** 같은 사람이 5분 안에 이어 보낸 메시지: 아바타·이름 생략 (MSG-08) */
  grouped: boolean;
  time: string;
  timeTitle: string;
  /** <time dateTime> 값 (ISO) */
  dateTime?: string;
  /** 행의 접근 가능한 이름 (예: "김지은, 오후 3:20"). 목록에서 ↑/↓로 행을 옮겨 다닐 때 읽힌다 */
  rowLabel?: string;
  edited?: string | null;
  /** "(편집됨)"에 마우스를 올리거나 포커스하면 보여줄 편집 시각 (MSG-05) */
  editedTitle?: string;
  status?: 'sent' | 'pending' | 'failed';
  highlighted?: boolean;
  toolbar?: ReactNode;
  /** MSG-03 나를 멘션한 메시지: bg.mention + 왼쪽 3px 막대 */
  mentioned?: boolean;
  /** PRES-03 이름 옆 상태 이모지 */
  statusEmoji?: ReactNode;
  /**
   * PRES-04 이름·아바타를 누르면 프로필 카드. 트리거를 감싸는 함수(팝오버 등)를 넘긴다.
   * part='avatar'는 Tab 정지가 겹치지 않게 tabIndex -1·aria-hidden으로 감싸면 된다(이름이 같은 일을 한다)
   */
  renderAuthor?: (author: ReactNode, part: 'avatar' | 'name') => ReactNode;
  /** 본문 아래: 리액션 줄, 스레드 요약 (MSG-07, THR-02) */
  extras?: ReactNode;
  /** 툴바 안 메뉴가 열려 있는 동안 툴바를 계속 보여준다 (메뉴 위치 기준점 유지) */
  toolbarOpen?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}

/** 06 §5.2 MessageItem 레이아웃. 본문(children)은 @weave/editor 렌더러로 그린다 */
export function MessageItem({
  userId,
  authorName,
  avatarUrl,
  grouped,
  time,
  timeTitle,
  dateTime,
  rowLabel,
  edited,
  editedTitle,
  status = 'sent',
  highlighted,
  toolbar,
  mentioned,
  statusEmoji,
  renderAuthor = (a) => a,
  extras,
  toolbarOpen,
  footer,
  children,
}: MessageItemProps) {
  const id = useId();
  return (
    <div
      // 메시지 하나 = article. 이름·시각으로 이름 붙인다(묶인 메시지는 이름이 안 보이므로 rowLabel)
      role="article"
      {...(grouped ? { 'aria-label': rowLabel } : { 'aria-labelledby': `${id}-author ${id}-time` })}
      // 06 §8 메시지에 포커스가 가면 툴바가 나오고 Tab으로 들어갈 수 있다. 행은 목록의 ↑/↓로 포커스한다
      tabIndex={-1}
      data-message-row=""
      className={cn(
        'group relative flex gap-2 px-5 hover:bg-muted focus-within:bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
        grouped ? 'py-0.5' : 'pt-2 pb-0.5',
        // 06 §5.2 mention: bg.mention + 왼쪽 막대 (색만이 아니라 막대로도 구분)
        mentioned &&
          'bg-mention before:absolute before:top-0 before:bottom-0 before:left-0 before:w-[3px] before:bg-mention-bar',
      )}
      data-mentioned={mentioned ? 'true' : undefined}
      aria-busy={status === 'pending' || undefined}
      data-highlighted={highlighted ? 'true' : undefined}
    >
      {/* MSG-09 점프 강조: bg.highlight를 유지하다가 투명도로 1초에 걸쳐 사라진다 (06 §4.5, 이동 없음) */}
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-0 bg-highlight transition-opacity duration-1000',
          highlighted ? 'opacity-100' : 'opacity-0',
        )}
      />
      <div className="relative w-9 shrink-0">
        {grouped ? (
          // 보이지 않을 때도 스크린리더에는 읽히도록 visibility가 아니라 투명도로 숨긴다
          <time
            title={timeTitle}
            dateTime={dateTime}
            className="block pt-0.5 text-right text-[11px] text-fg-subtle opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
          >
            {time}
          </time>
        ) : (
          renderAuthor(
            <Avatar userId={userId} name={authorName} src={avatarUrl ?? null} size={36} />,
            'avatar',
          )
        )}
      </div>
      <div className="relative min-w-0 flex-1">
        {!grouped && (
          <div className="flex items-baseline gap-2">
            {renderAuthor(
              <span id={`${id}-author`} className="font-bold text-fg">
                {authorName}
              </span>,
              'name',
            )}
            {statusEmoji && <span className="text-sm leading-none">{statusEmoji}</span>}
            <time
              id={`${id}-time`}
              title={timeTitle}
              dateTime={dateTime}
              className="text-xs text-fg-subtle"
            >
              {time}
            </time>
          </div>
        )}
        {/* 06 §5.2 pending: 본문만 흐리게 (이름·시간·"전송 중…" 문구는 그대로) */}
        <div className={cn('text-fg', status === 'pending' && 'opacity-60')}>
          {children}
          {edited && (
            <Tooltip content={editedTitle}>
              <span
                tabIndex={editedTitle ? 0 : undefined}
                className="ml-1 rounded-sm text-xs text-fg-subtle focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
              >
                {edited}
              </span>
            </Tooltip>
          )}
        </div>
        {extras}
        {footer}
      </div>
      {toolbar && (
        <div
          className={cn(
            // display:none이면 Tab으로 들어갈 수 없다. 행에 포커스가 오면 보이게 바뀐 뒤 Tab으로 들어간다
            'absolute -top-3 right-5 z-10 flex rounded-md border border-line bg-canvas shadow-sm group-focus-within:visible group-hover:visible',
            toolbarOpen ? 'visible' : 'invisible',
          )}
        >
          {toolbar}
        </div>
      )}
    </div>
  );
}

/** 참여·나감·주제 변경 같은 시스템 메시지 (MSG-08) */
export function SystemMessageItem({
  children,
  time,
  timeTitle,
  dateTime,
}: {
  children: ReactNode;
  time: string;
  timeTitle: string;
  dateTime?: string;
}) {
  return (
    <div className="flex gap-2 px-5 py-1 text-sm text-fg-muted">
      <time
        title={timeTitle}
        dateTime={dateTime}
        className="w-9 shrink-0 pt-0.5 text-right text-[11px] text-fg-subtle"
      >
        {time}
      </time>
      <p className="min-w-0 flex-1 italic">{children}</p>
    </div>
  );
}
