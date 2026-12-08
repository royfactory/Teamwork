import { cn } from '../cn.js';
import { Badge } from '../primitives/Badge.js';

export interface WorkspaceRailItemProps {
  name: string;
  href: string;
  /** 접근 가능한 전체 이름 (예: "세아상역, 안 읽은 메시지 있음, 멘션 3개") */
  label: string;
  /** 마우스를 올렸을 때 보이는 이름 + 단축키 */
  title: string;
  active: boolean;
  hasUnread: boolean;
  mentionCount: number;
  /** @deprecated 링크 label에 포함한다 */
  mentionLabel?: string;
  iconUrl?: string | null;
  onNavigate?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}

/**
 * 06 §5.2 WorkspaceRail 아이콘 40 · 활성은 흰 테두리 + 왼쪽 막대 4px · 안 읽음 점 · 멘션 뱃지 (WS-02).
 * 안 읽음은 왼쪽 점(모양), 멘션은 숫자 뱃지로 보여 색만으로 구분하지 않는다.
 */
export function WorkspaceRailItem({
  name,
  href,
  label,
  title,
  active,
  hasUnread,
  mentionCount,
  iconUrl,
  onNavigate,
}: WorkspaceRailItemProps) {
  return (
    <div className="relative" data-unread={hasUnread ? 'true' : 'false'}>
      {active ? (
        <span
          aria-hidden
          className="absolute top-2 -left-[14px] h-6 w-1 rounded-r bg-fg-on-brand"
        />
      ) : (
        hasUnread && (
          <span
            aria-hidden
            data-testid="rail-unread-dot"
            className="absolute top-4 -left-[12px] size-2 rounded-full bg-fg-on-brand"
          />
        )
      )}
      <a
        href={href}
        title={title}
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        onClick={onNavigate}
        className={cn(
          'flex size-10 items-center justify-center overflow-hidden rounded-lg bg-sidebar-active text-sm font-bold text-fg-on-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg-on-brand',
          // 비활성도 흐리게 하지 않는다(이니셜 대비). 활성은 흰 테두리 + 왼쪽 막대로 구분
          active && 'ring-2 ring-fg-on-brand',
        )}
      >
        {iconUrl ? (
          <img src={iconUrl} alt="" className="size-full object-cover" />
        ) : (
          <span aria-hidden>{[...name][0]}</span>
        )}
      </a>
      {mentionCount > 0 && (
        // 링크 이름(label)에 이미 멘션 수가 있으므로 뱃지는 읽지 않는다
        <Badge
          count={mentionCount}
          className="pointer-events-none absolute -top-1.5 -right-1.5 rounded-full ring-2 ring-rail"
        />
      )}
    </div>
  );
}
