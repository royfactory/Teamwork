import { cn } from '../cn.js';

export type Presence = 'online' | 'away' | 'dnd' | 'offline';
/** 점이 놓이는 면. 테두리(ring)와 자리 비움 원의 안쪽을 그 면 색으로 칠해 빈 원으로 보이게 한다 */
export type PresenceSurface = 'canvas' | 'sidebar' | 'rail';
const SURFACE: Record<PresenceSurface, { ring: string; fill: string }> = {
  canvas: { ring: 'ring-canvas', fill: 'bg-canvas' },
  sidebar: { ring: 'ring-sidebar', fill: 'bg-sidebar' },
  rail: { ring: 'ring-rail', fill: 'bg-rail' },
};

/**
 * 06 §5.1 PresenceDot 8 / 10 / 12. online(채운 원) / away(테두리만 있는 원) / dnd(달, NOTI-05) / offline(그리지 않음).
 * 색만이 아니라 모양으로도 구분한다. 배경색 테두리 2px(ring)로 아바타에서 떼어 낸다.
 * label이 있으면 스크린리더가 읽는다(없으면 주변 문구가 상태를 말한다고 보고 숨긴다)
 */
export function PresenceDot({
  presence,
  size = 10,
  label,
  surface = 'canvas',
  className,
}: {
  presence: Presence;
  size?: 8 | 10 | 12;
  label?: string;
  surface?: PresenceSurface;
  className?: string;
}) {
  const sf = SURFACE[surface];
  if (presence === 'offline') return null;
  if (presence === 'dnd')
    return (
      <span
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        data-presence="dnd"
        className={cn(
          'inline-flex shrink-0 items-center justify-center rounded-full ring-2',
          sf.ring,
          sf.fill,
          className,
        )}
        style={{ width: size + 2, height: size + 2 }}
      >
        {/* 초승달: 채운 원에서 겹친 원을 뺀 모양 (색이 아니라 모양으로 구분) */}
        <svg viewBox="0 0 10 10" width={size} height={size} aria-hidden className="text-away">
          <path d="M6.8 0.6A4.6 4.6 0 1 0 9.4 6.6 3.6 3.6 0 0 1 6.8 0.6Z" fill="currentColor" />
        </svg>
      </span>
    );
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-presence={presence}
      className={cn(
        'inline-block shrink-0 rounded-full ring-2',
        sf.ring,
        presence === 'online' ? 'bg-online' : `border-2 border-away ${sf.fill}`,
        className,
      )}
      style={{ width: size, height: size }}
    />
  );
}
