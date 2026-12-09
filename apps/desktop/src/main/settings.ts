import {
  DEFAULT_DESKTOP_SETTINGS,
  DesktopLanguage,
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

/** UX-07 settings.json의 `language`(웹이 마지막으로 알려 준 셸 언어). 없거나 잘못되면 null → OS 언어 */
export function parseStoredLanguage(raw: unknown): DesktopLanguage | null {
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).language : undefined;
  const r = DesktopLanguage.safeParse(v);
  return r.success ? r.data : null;
}

/** settings.json에 쓰는 모양. language는 셸 내부 값이라 getSettings(DesktopSettings)에는 싣지 않는다 */
export function serializeSettings(
  settings: DesktopSettings,
  language: DesktopLanguage | null,
): Record<string, unknown> {
  return language ? { ...settings, language } : { ...settings };
}
