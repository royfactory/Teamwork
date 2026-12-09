import { DEFAULT_WORKSPACE_SETTINGS, type workspaces } from '@weave/db';
import type {
  WorkspaceDetailDto,
  WorkspaceDto,
  WorkspaceInfoDto,
  WorkspaceRole,
  WorkspaceSettingsDto,
} from '@weave/shared';
import { PROVISIONAL } from '../../common/defaults/provisional.js';
import { workspaceIconUrls } from '../users/avatar-url.js';

export type WorkspaceRow = typeof workspaces.$inferSelect;

/** jsonb settings에 빠진 키가 있어도(예전 행) 기본값으로 채운다 */
export const settingsOf = (w: Pick<WorkspaceRow, 'settings'>): WorkspaceSettingsDto => ({
  ...DEFAULT_WORKSPACE_SETTINGS,
  ...w.settings,
  // 03 §17 Q5 잠정 기본값 (08 D-Q5)
  maxFileSizeMb:
    (w.settings as Partial<WorkspaceSettingsDto>).maxFileSizeMb ?? PROVISIONAL.fileMaxSizeMbDefault,
});

export function toWorkspaceDto(w: WorkspaceRow, role: WorkspaceRole): WorkspaceDto {
  const iconUrls = workspaceIconUrls(w);
  return { id: w.id, name: w.name, slug: w.slug, iconUrl: iconUrls?.s192 ?? null, iconUrls, role };
}

export function toWorkspaceInfoDto(w: WorkspaceRow): WorkspaceInfoDto {
  const { role: _role, ...base } = toWorkspaceDto(w, 'member');
  return { ...base, ownerId: w.ownerId, settings: settingsOf(w) };
}

export const toWorkspaceDetailDto = (w: WorkspaceRow, role: WorkspaceRole): WorkspaceDetailDto => ({
  ...toWorkspaceInfoDto(w),
  role,
});
