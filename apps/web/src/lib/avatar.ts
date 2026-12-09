import type { UserDto, WorkspaceDto } from '@weave/shared';
import { viaBasePath } from './basePath';

/**
 * AUTH-06 화면 크기에 맞는 아바타 서명 URL (s32 / s72 / s192). 없으면 하위 호환 avatarUrl.
 * URL이 만료되면 이미지가 깨지고 Avatar가 이니셜로 대신한다(다음 bootstrap·user.updated에서 새 URL)
 */
export function avatarSrc(
  u: Pick<UserDto, 'avatarUrl' | 'avatarUrls'> | null | undefined,
  size: number,
): string | null {
  if (!u) return null;
  const urls = u.avatarUrls;
  if (urls) {
    if (Date.parse(urls.expiresAt) <= Date.now()) return null;
    return viaBasePath(size <= 32 ? urls.s32 : size <= 72 ? urls.s72 : urls.s192);
  }
  return u.avatarUrl ? viaBasePath(u.avatarUrl) : null;
}

/**
 * WS-05 워크스페이스 아이콘: 칸 크기(CSS px)에 기기 픽셀 비율을 곱해 맞는 크기(s32/s72/s192)를 고른다.
 * 만료됐거나 없으면 하위 호환 iconUrl, 그것도 없으면 null(이니셜 아이콘)
 */
export function workspaceIconSrc(
  w: Pick<WorkspaceDto, 'iconUrl' | 'iconUrls'> | null | undefined,
  slotPx: number,
  dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
): string | null {
  if (!w) return null;
  const urls = w.iconUrls;
  if (urls) {
    if (Date.parse(urls.expiresAt) <= Date.now()) return null;
    const px = slotPx * dpr;
    return viaBasePath(px <= 32 ? urls.s32 : px <= 72 ? urls.s72 : urls.s192);
  }
  return w.iconUrl ? viaBasePath(w.iconUrl) : null;
}
