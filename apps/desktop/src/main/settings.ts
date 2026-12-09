import {
  DEFAULT_DESKTOP_SETTINGS,
  DesktopSettings,
  type UpdateDesktopSettingsArgs,
} from '@weave/shared';

// 기기별 셸 설정 (userData/settings.json). 파일이 깨졌거나 키가 빠졌으면 기본값으로 채운다

export function parseStoredSettings(raw: unknown): DesktopSettings {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const merged: Record<string, unknown> = { ...DEFAULT_DESKTOP_SETTINGS };
  for (const k of Object.keys(DEFAULT_DESKTOP_SETTINGS)) {
    if (typeof obj[k] === 'boolean') merged[k] = obj[k];
  }
  return DesktopSettings.parse(merged);
}

export function applySettingsUpdate(
  current: DesktopSettings,
  patch: UpdateDesktopSettingsArgs,
): DesktopSettings {
  return DesktopSettings.parse({ ...current, ...patch });
}
