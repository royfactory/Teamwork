import type { UserDto } from '@weave/shared';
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
