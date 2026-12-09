import { describe, expect, it, vi } from 'vitest';
import { packagingPlan } from '../../scripts/packaging-env.mjs';
import { createTranslator } from './i18n.js';
import { buildMenuTemplate, buildTrayMenuTemplate } from './menu.js';

// 디자인 검토(2026-12-09) 지적 사항

const okEnv = {
  WEAVE_WEB_ORIGIN: 'https://weave.sae-a.com',
  WEAVE_DESKTOP_UPDATE_FEED: 'https://dl.sae-a.com/',
};
const t = createTranslator('ko');

describe('DESK-01 06 §6 임시 아이콘은 배포 설치 파일에 넣지 않는다', () => {
  it('원본 SVG가 없으면 배포 빌드는 실패한다', () => {
    expect(packagingPlan(okEnv, []).errors.join()).toMatch(/원본 SVG/);
    expect(packagingPlan(okEnv, [], { brandSvgs: ['symbol-white.svg'] }).errors).toEqual([]);
  });
  it('WEAVE_DESKTOP_ALLOW_PLACEHOLDER_ICON=1이면 경고만 남기고 진행한다', () => {
    const p = packagingPlan({ ...okEnv, WEAVE_DESKTOP_ALLOW_PLACEHOLDER_ICON: '1' }, []);
    expect(p.errors).toEqual([]);
    expect(p.warnings.join()).toMatch(/임시 아이콘/);
    expect(
      packagingPlan({ ...okEnv, WEAVE_DESKTOP_ALLOW_PLACEHOLDER_ICON: 'true' }, []).errors,
    ).toHaveLength(1);
  });
  it('--dir(로컬 확인)는 검사하지 않는다', () => {
    const p = packagingPlan(okEnv, ['--dir']);
    expect(p.errors).toEqual([]);
    expect(p.warnings).toEqual([]);
  });
});

describe('DESK-06 메뉴 이름', () => {
  it('"환경설정…"이 아니라 "설정…"', () => {
    for (const platform of ['darwin', 'win32'] as const) {
      const m = buildMenuTemplate({
        platform,
        version: '0.1.0',
        devTools: false,
        t,
        handlers: { command: vi.fn(), back: vi.fn(), forward: vi.fn(), openInBrowser: vi.fn() },
      });
      const sub = m[0]!.submenu as { id?: string; label?: string }[];
      expect(sub.find((i) => i.id === 'preferences')?.label).toBe('설정…');
    }
  });
});

describe('DESK-03 트레이 방해금지 라벨', () => {
  const label = (dndActive: boolean) =>
    buildTrayMenuTemplate({ t, dndActive, open: vi.fn(), toggleDnd: vi.fn(), quit: vi.fn() }).find(
      (i) => i.id === 'dnd',
    );
  it('꺼져 있으면 "방해금지 (1시간)", 켜져 있으면 체크된 "방해금지"', () => {
    expect(label(false)).toMatchObject({ label: '방해금지 (1시간)', checked: false });
    expect(label(true)).toMatchObject({ label: '방해금지', checked: true });
    expect(createTranslator('en')('tray.dndOneHour')).toBe('Do Not Disturb (1 hour)');
  });
});

describe('UX-07 셸 i18n 키', () => {
  it('쓰지 않는 update.ready 키가 없다', () => {
    expect(() => createTranslator('ko')('update.ready' as never)).toThrow();
  });
});
