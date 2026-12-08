import { useMemo, useRef, useState, type KeyboardEvent } from 'react';

export interface PickerEmoji {
  /** 단축 이름 (저장·리액션에 쓰는 값) */
  name: string;
  char: string;
  label: string;
  group: number;
  /** 검색어 (단축 이름 별칭, 태그) */
  keywords: string;
}

export interface EmojiPickerProps {
  emojis: PickerEmoji[];
  groups: Array<{ id: number; label: string }>;
  /** 최근 쓴 이모지 단축 이름 (앞에 따로 보여준다) */
  recent?: string[];
  labels: { search: string; recent: string; empty: string };
  onPick: (name: string) => void;
}

const COLS = 8;
type Section = { id: number; label: string; items: PickerEmoji[] };

/**
 * 섹션(그룹) 경계를 고려한 이동. 같은 섹션 안에서는 8열 격자, 섹션을 넘으면 같은 열로.
 * 첫 줄에서 ↑는 -1(검색창으로)
 */
export function moveIndex(sizes: number[], flat: number, key: string): number {
  let s = 0;
  let i = flat;
  while (s < sizes.length && i >= sizes[s]!) i -= sizes[s++]!;
  const start = flat - i;
  const total = sizes.reduce((a, b) => a + b, 0);
  const col = i % COLS;
  if (key === 'ArrowRight') return Math.min(total - 1, flat + 1);
  if (key === 'ArrowLeft') return Math.max(0, flat - 1);
  if (key === 'ArrowDown') {
    if (i + COLS < sizes[s]!) return flat + COLS;
    const lastRowStart = Math.floor((sizes[s]! - 1) / COLS) * COLS;
    if (i < lastRowStart) return start + sizes[s]! - 1; // 마지막 줄이 짧으면 그 줄 끝으로
    if (s + 1 >= sizes.length) return flat;
    return start + sizes[s]! + Math.min(col, sizes[s + 1]! - 1);
  }
  if (key === 'ArrowUp') {
    if (i - COLS >= 0) return flat - COLS;
    if (s === 0) return -1;
    const prev = sizes[s - 1]!;
    const prevStart = start - prev;
    const lastRow = Math.floor((prev - 1) / COLS) * COLS;
    return prevStart + Math.min(lastRow + col, prev - 1);
  }
  return flat;
}

/**
 * 06 §5.2 이모지 선택기 (MSG-04, MSG-07, PRES-03): 검색 + 그룹별 버튼 묶음.
 * Tab 정지는 검색창과 격자 하나(roving tabindex). 검색창에서 ↓로 들어가 방향키로 옮기고 Enter로 고른다.
 * 대화상자 역할은 감싸는 팝오버가 맡는다
 */
export function EmojiPicker({ emojis, groups, recent = [], labels, onPick }: EmojiPickerProps) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const term = q.trim().toLowerCase();
  const byName = useMemo(() => new Map(emojis.map((e) => [e.name, e])), [emojis]);
  const sections = useMemo<Section[]>(() => {
    if (term) {
      const hits = emojis.filter(
        (e) =>
          e.name.includes(term) ||
          e.label.toLowerCase().includes(term) ||
          e.keywords.includes(term),
      );
      return [{ id: -2, label: labels.search, items: hits.slice(0, 200) }];
    }
    const out: Section[] = [];
    const rec = recent.map((n) => byName.get(n)).filter((e): e is PickerEmoji => !!e);
    if (rec.length) out.push({ id: -1, label: labels.recent, items: rec });
    for (const g of groups) out.push({ ...g, items: emojis.filter((e) => e.group === g.id) });
    return out.filter((s) => s.items.length > 0);
  }, [term, emojis, groups, recent, byName, labels]);
  const sizes = sections.map((s) => s.items.length);
  const flat = sections.flatMap((s) => s.items);
  const current = Math.min(active, Math.max(0, flat.length - 1));

  const focusAt = (i: number) => {
    if (i < 0) return search.current?.focus();
    setActive(i);
    grid.current?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.focus();
  };
  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      focusAt(moveIndex(sizes, current, e.key));
    } else if (e.key === 'Home') focusAt(0);
    else if (e.key === 'End') focusAt(flat.length - 1);
  };

  let index = -1;
  return (
    <div className="flex w-[320px] flex-col">
      <div className="border-b border-line p-2">
        <input
          ref={search}
          type="search"
          aria-label={labels.search}
          placeholder={labels.search}
          value={q}
          autoFocus
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && flat.length) {
              e.preventDefault();
              focusAt(current);
            } else if (e.key === 'Enter' && flat[0]) {
              e.preventDefault();
              onPick(flat[0].name);
            }
          }}
          className="h-8 w-full rounded-md border border-line-strong bg-canvas px-2 text-sm text-fg placeholder:text-fg-subtle focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
        />
      </div>
      <div ref={grid} className="max-h-72 overflow-y-auto p-2" onKeyDown={onGridKey}>
        {flat.length === 0 && <p className="p-2 text-sm text-fg-muted">{labels.empty}</p>}
        {sections.map((s) => (
          <section key={s.id} aria-label={s.label}>
            <h3
              className="sticky top-0 bg-canvas py-1 text-xs font-semibold text-fg-muted"
              aria-hidden
            >
              {s.label}
            </h3>
            <div role="group" aria-label={s.label} className="grid grid-cols-8 gap-0.5">
              {s.items.map((e) => {
                index += 1;
                const i = index;
                return (
                  <button
                    key={`${s.id}-${e.name}`}
                    type="button"
                    data-i={i}
                    tabIndex={i === current ? 0 : -1}
                    aria-label={e.label}
                    title={`:${e.name}:`}
                    onClick={() => onPick(e.name)}
                    onFocus={() => setActive(i)}
                    className="flex size-9 items-center justify-center rounded-md text-xl hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
                  >
                    <span aria-hidden>{e.char}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
