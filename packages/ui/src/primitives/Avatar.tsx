import { useState } from 'react';
import { cn } from '../cn.js';
import { PresenceDot, type Presence, type PresenceSurface } from './PresenceDot.js';

const COLORS = [
  'bg-avatar-1',
  'bg-avatar-2',
  'bg-avatar-3',
  'bg-avatar-4',
  'bg-avatar-5',
  'bg-avatar-6',
] as const;

/** 사용자 ID로 6색 중 하나를 고른다 (06 §5.1) */
export function avatarColor(id: string): (typeof COLORS)[number] {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length]!;
}

export function initials(name: string): string {
  const t = name.trim();
  if (!t) return '?';
  // 한글 이름은 마지막 두 글자(이름), 영문은 첫 글자
  return /[가-힣]/.test(t) ? [...t.replace(/\s/g, '')].slice(-2).join('') : t[0]!.toUpperCase();
}

export interface AvatarProps {
  userId: string;
  name: string;
  src?: string | null;
  size?: 20 | 24 | 32 | 36 | 72 | 192;
  className?: string;
  /** PRES-01 아바타 우하단 점. offline이면 그리지 않는다 */
  presence?: Presence;
  presenceLabel?: string;
  /** 점이 놓이는 면 (사이드바·레일 위면 바꾼다) */
  presenceSurface?: PresenceSurface;
}

export function Avatar({ presence, presenceLabel, presenceSurface, ...props }: AvatarProps) {
  if (!presence || presence === 'offline') return <AvatarImage {...props} />;
  const base = props.size && props.size >= 72 ? 12 : props.size && props.size <= 24 ? 8 : 10;
  // 방해금지 달은 8px이면 모양을 알아보기 어렵다 → 최소 10px
  const dot = presence === 'dnd' ? (Math.max(base, 10) as 10 | 12) : base;
  return (
    <span className="relative inline-flex shrink-0">
      <AvatarImage {...props} />
      <PresenceDot
        presence={presence}
        size={dot}
        label={presenceLabel}
        surface={presenceSurface}
        className="absolute -right-0.5 -bottom-0.5"
      />
    </span>
  );
}

function AvatarImage({ userId, name, src, size = 36, className }: AvatarProps) {
  // AUTH-06 서명 URL이 만료되었거나 아직 처리 중이면 이니셜로 대신한다
  const [failed, setFailed] = useState<string | null>(null);
  const font =
    size <= 24 ? 'text-[9px]' : size <= 36 ? 'text-xs' : size <= 72 ? 'text-2xl' : 'text-6xl';
  return src && failed !== src ? (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      onError={() => setFailed(src)}
      className={cn('shrink-0 rounded-full object-cover', className)}
    />
  ) : (
    // 이니셜은 장식이다(이름은 옆에 글자로 있거나 버튼 이름에 있다). 글자 노드가 아니라 ::before로 그려
    // 버튼·링크 안에 있어도 "보이는 글자 = 이름" 검사(WCAG 2.5.3, UX-06 axe)에 섞이지 않게 한다.
    // 흰 글자 대비는 06 §5.1 아바타 6색 표(최소 4.84)로 확인한다
    <span
      aria-hidden
      data-initials={initials(name)}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center rounded-full font-bold text-fg-on-brand before:content-[attr(data-initials)]',
        avatarColor(userId),
        font,
        className,
      )}
      style={{ width: size, height: size }}
    />
  );
}
