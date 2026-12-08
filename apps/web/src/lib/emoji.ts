import type { PickerEmoji } from '@weave/ui';
import { useEffect, useState } from 'react';
import chars from 'virtual:emoji-chars';

// MSG-04 / MSG-07 / PRES-03 이모지 (06 §5.2)
// - 렌더링용 맵: 단축 이름 → 글자 (빌드할 때 만든 약 15KB gzip). 메시지·리액션·상태·빠른 리액션은 바로 그린다
// - 선택기용 데이터: 한국어 이름·태그·그룹 (600KB 남짓, 별도 청크). 선택기를 열 때, `:` 뒤 두 글자일 때만 불러온다

export interface EmojiData {
  byName: Map<string, PickerEmoji>;
  list: PickerEmoji[];
  groups: Array<{ id: number; label: string }>;
}

let data: EmojiData | null = null;
let loading: Promise<EmojiData> | null = null;
const listeners = new Set<() => void>();

const norm = (hex: string) => hex.replace(/-FE0F/g, '').toUpperCase();

export function loadEmoji(): Promise<EmojiData> {
  if (data) return Promise.resolve(data);
  loading ??= Promise.all([
    import('emojibase-data/ko/compact.json'),
    import('emojibase-data/en/shortcodes/github.json'),
    import('emojibase-data/ko/messages.json'),
  ]).then(([c, g, m]) => {
    const compact = (
      c as {
        default: Array<{
          hexcode: string;
          label: string;
          unicode: string;
          group?: number;
          tags?: string[];
        }>;
      }
    ).default;
    const codes = (g as { default: Record<string, string | string[]> }).default;
    const shortcodes = new Map<string, string[]>();
    for (const [hex, v] of Object.entries(codes))
      shortcodes.set(norm(hex), Array.isArray(v) ? v : [v]);
    const list: PickerEmoji[] = [];
    const byName = new Map<string, PickerEmoji>();
    for (const e of compact) {
      const names = shortcodes.get(norm(e.hexcode));
      if (!names?.length || e.group === undefined || e.group === 2) continue; // 2: 피부톤 등 구성 요소
      const item: PickerEmoji = {
        name: names[0]!,
        char: e.unicode,
        label: e.label,
        group: e.group,
        keywords: [...names, ...(e.tags ?? [])].join(' ').toLowerCase(),
      };
      list.push(item);
      for (const n of names) byName.set(n, item);
    }
    const msgs = (m as { default: { groups: Array<{ order: number; message: string }> } }).default;
    const groups = msgs.groups
      .filter((x) => x.order !== 2 && list.some((e) => e.group === x.order))
      .map((x) => ({ id: x.order, label: x.message }));
    data = { byName, list, groups };
    listeners.forEach((l) => l());
    return data;
  });
  return loading;
}

/** 렌더링용 맵에서 바로 찾는다 (데이터를 불러오지 않는다) */
export const emojiChar = (name: string): string | undefined =>
  (chars as Record<string, string>)[name] ?? data?.byName.get(name)?.char;

/** 선택기용 데이터: 이미 불러왔으면 바로, 아니면 null (load=false면 불러오기를 시작하지 않는다) */
export function useEmojiDataIfLoaded(): EmojiData | null {
  const [, force] = useState(0);
  useEffect(() => {
    if (data) return;
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return data;
}

/** 이모지 데이터를 쓰는 컴포넌트: 처음 그릴 때 불러오기를 시작하고, 다 되면 다시 그린다 */
export function useEmojiData(): EmojiData | null {
  const [, force] = useState(0);
  useEffect(() => {
    if (data) return;
    const l = () => force((n) => n + 1);
    listeners.add(l);
    void loadEmoji();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return data;
}

/** MSG-04 `:` 자동완성: 단축 이름 앞부분 일치 > 포함 > 한국어 이름·태그 포함 */
export function searchEmoji(d: EmojiData | null, query: string, limit = 8): PickerEmoji[] {
  if (!d) return [];
  const q = query.toLowerCase();
  const starts: PickerEmoji[] = [];
  const contains: PickerEmoji[] = [];
  const other: PickerEmoji[] = [];
  for (const e of d.list) {
    if (e.name.startsWith(q)) starts.push(e);
    else if (e.name.includes(q)) contains.push(e);
    else if (e.keywords.includes(q) || e.label.includes(q)) other.push(e);
    if (starts.length >= limit) break;
  }
  return [...starts, ...contains, ...other].slice(0, limit);
}

/** 테스트용: 데이터를 직접 넣는다 */
export function setEmojiDataForTest(d: EmojiData | null) {
  data = d;
}

// ── 최근 쓴 이모지 (선택기 맨 앞) ──
const RECENT = 'weave:recent-emoji';
export function recentEmoji(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT) ?? '[]') as string[];
  } catch {
    return [];
  }
}
export function rememberEmoji(name: string) {
  try {
    localStorage.setItem(
      RECENT,
      JSON.stringify([name, ...recentEmoji().filter((n) => n !== name)].slice(0, 16)),
    );
  } catch {
    // 저장 공간 없음
  }
}

/**
 * 전체 데이터를 불러오기 전 `:` 자동완성: 렌더링용 맵의 단축 이름만으로 찾는다(앞부분 일치 먼저).
 * 데이터가 오면 다음 입력부터 한국어 이름·태그로도 찾는다
 */
export function searchEmojiNames(query: string, limit = 8): Array<{ name: string; char: string }> {
  const q = query.toLowerCase();
  const map = chars as Record<string, string>;
  const starts: string[] = [];
  const contains: string[] = [];
  for (const n of Object.keys(map)) {
    if (n.startsWith(q)) starts.push(n);
    else if (n.includes(q)) contains.push(n);
  }
  return [...starts.sort(), ...contains.sort()]
    .slice(0, limit)
    .map((name) => ({ name, char: map[name]! }));
}
