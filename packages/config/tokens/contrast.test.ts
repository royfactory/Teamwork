// 06 §2.4 대비 검증을 CI에서 자동으로 확인한다. 기준 미달이면 테스트가 실패한다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8');

function block(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf('}', start));
  const vars = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars.set(m[1]!, m[2]!.trim());
  return vars;
}
const light = block(':root');
const dark = new Map([...light, ...block("[data-theme='dark']")]);

function resolve(vars: Map<string, string>, name: string): string {
  let value = vars.get(name);
  for (let i = 0; value?.startsWith('var(') && i < 5; i++) value = vars.get(value.slice(4, -1));
  if (!value || !/^#[0-9a-f]{6}$/i.test(value))
    throw new Error(`${name} → ${value} (불투명 hex가 아님)`);
  return value;
}
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

// [전경, 배경, 최소 대비] — 텍스트 4.5, 비텍스트(상태 점 등) 3.0
const TEXT_PAIRS: Array<[string, string, number]> = [
  ['--text-primary', '--bg-canvas', 4.5],
  ['--text-secondary', '--bg-canvas', 4.5],
  ['--text-secondary', '--bg-subtle', 4.5],
  ['--text-tertiary', '--bg-canvas', 4.5],
  ['--text-tertiary', '--bg-subtle', 4.5],
  ['--text-link', '--bg-canvas', 4.5],
  ['--text-link', '--bg-subtle', 4.5],
  ['--text-brand', '--bg-canvas', 4.5],
  ['--text-on-brand', '--action-primary', 4.5],
  ['--text-on-brand', '--action-primary-hover', 4.5],
  ['--text-on-brand', '--badge-mention', 4.5],
  ['--text-on-brand', '--bg-sidebar-active', 4.5],
  ['--text-on-brand', '--bg-tooltip', 4.5],
  // SRCH-01 검색어 강조 (bg.highlight 위 링크 색 글자)
  ['--text-link', '--bg-highlight', 4.5],
  // FILE-02 라이트박스 위 흰 글자·버튼
  ['--text-on-brand', '--bg-lightbox', 4.5],
  ['--text-on-brand', '--action-danger-hover', 4.5],
  ['--text-on-brand', '--badge-count', 4.5],
  // 06 §5.2 자동완성·빠른 전환기 현재 항목 막대, 멘션 메시지 막대 (비텍스트)
  ['--bg-mention-bar', '--bg-canvas', 3.0],
  // MSG-03 @channel 칩, MSG-07 내가 누른 리액션 테두리, PRES-01 자리 비움 원
  ['--text-broadcast', '--bg-broadcast', 4.5],
  ['--border-selected', '--bg-canvas', 3.0],
  ['--status-away', '--bg-sidebar', 3.0],
  // 위험·오류 글자 (H1)
  ['--text-danger', '--bg-canvas', 4.5],
  ['--text-danger', '--bg-subtle', 4.5],
  ['--text-danger', '--bg-muted', 4.5],
  ['--text-danger', '--bg-highlight', 4.5],
  // MSG-09 점프 강조된 메시지(본문·보조·시간)와 알림 줄
  ['--text-primary', '--bg-highlight', 4.5],
  ['--text-secondary', '--bg-highlight', 4.5],
  ['--text-tertiary', '--bg-highlight', 4.5],
  ['--text-sidebar', '--bg-sidebar', 4.5],
  // NOTI-04 사이드바 위 배너(surface=sidebar): 레일 색 면의 글자, 사이드바와의 경계(text.sidebar-muted 테두리)
  ['--text-sidebar', '--bg-rail', 4.5],
  ['--text-sidebar-muted', '--bg-rail', 4.5],
  ['--text-sidebar-muted', '--bg-sidebar', 3.0],
  // SRCH-01 상단 검색창(레일 색 띠) 테두리·자리표시 글자
  ['--text-sidebar-muted', '--bg-rail', 3.0],
  ['--text-sidebar-muted', '--bg-sidebar', 4.5],
  ['--status-online', '--bg-sidebar', 3.0],
  ...[1, 2, 3, 4, 5, 6].map((i): [string, string, number] => [
    '--text-on-brand',
    `--avatar-${i}`,
    4.5,
  ]),
  // MSG-02 코드블록 구문 강조: 코드블록 배경(bg.subtle)과 인라인(bg.canvas) 모두
  ...['keyword', 'string', 'number', 'function', 'type', 'comment'].flatMap(
    (k): Array<[string, string, number]> => [
      [`--code-${k}`, '--bg-subtle', 4.5],
      [`--code-${k}`, '--bg-canvas', 4.5],
    ],
  ),
];
const LIGHT_ONLY: Array<[string, string, number]> = [
  // 나를 멘션한 칩: blue-600 배경 + 흰 글자 / 멘션 막대와 canvas
  ['--text-on-brand', '--bg-mention-bar', 4.5],
  ['--status-away', '--bg-canvas', 3.0],
  ['--text-danger', '--bg-mention', 4.5],
  // 입력창 테두리 (비텍스트)
  ['--border-strong', '--bg-canvas', 3.0],
  ['--border-strong', '--bg-subtle', 3.0],
  ['--text-tertiary', '--bg-mention', 4.5],
  ['--text-link', '--bg-mention', 4.5],
  // NOTI-04 info 배너(blue-50) 본문·버튼 글자
  ['--text-primary', '--bg-mention', 4.5],
  ['--text-secondary', '--bg-mention', 4.5],
];
const DARK_ONLY: Array<[string, string, number]> = [
  ['--border-strong', '--bg-canvas', 3.0],
  ['--border-strong', '--bg-subtle', 3.0],
  ['--text-tertiary', '--bg-muted', 4.5],
];

describe('06 §2.4 토큰 대비 (WCAG AA)', () => {
  for (const [theme, vars, pairs] of [
    ['light', light, [...TEXT_PAIRS, ...LIGHT_ONLY]],
    ['dark', dark, [...TEXT_PAIRS, ...DARK_ONLY]],
  ] as const) {
    for (const [fg, bg, min] of pairs) {
      it(`${theme}: ${fg} / ${bg} ≥ ${min}`, () => {
        expect(contrast(resolve(vars, fg), resolve(vars, bg))).toBeGreaterThanOrEqual(min);
      });
    }
  }

  it('CI 블루 #0077C8은 흰 배경에서 4.70:1이다 (06 §2.4 기준값)', () => {
    expect(contrast('#0077c8', '#ffffff')).toBeCloseTo(4.7, 1);
  });
});
