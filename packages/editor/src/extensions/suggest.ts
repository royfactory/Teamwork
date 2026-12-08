import { Extension, type Editor, type Range } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion from '@tiptap/suggestion';
import type { DocNode } from '@weave/shared';

// MSG-03 `@` 사람, MSG-04 `#` 채널 · `:` 이모지 자동완성.
// 항목 계산과 목록 UI는 앱이 맡는다(대화방 멤버 우선 등). 이 확장은 트리거·키보드·삽입만 한다

export type SuggestKind = 'user' | 'channel' | 'emoji';
type Inline = Extract<DocNode, { type: 'mention' | 'channelLink' | 'emoji' }>;

export interface SuggestItem {
  id: string;
  label: string;
  description?: string | null;
  /** 목록 아이콘(앱이 그린다) 식별용 */
  icon?: unknown;
  hint?: string | null;
  /** 고르면 넣을 노드 (emoji면 attrs에 표시용 char를 더할 수 있다) */
  insert: Inline & { attrs: Inline['attrs'] & { char?: string } };
}

export interface SuggestSource {
  users(query: string): SuggestItem[];
  channels(query: string): SuggestItem[];
  emoji(query: string): SuggestItem[];
}

export interface SuggestView {
  /** 목록 id (입력창 aria-controls / 항목 id = `${listId}-${i}`) */
  listId: string;
  kind: SuggestKind;
  query: string;
  items: SuggestItem[];
  activeIndex: number;
  anchor: { left: number; top: number; bottom: number } | null;
  pick(index: number): void;
  hover(index: number): void;
}

export interface SuggestController {
  listId: string;
  source: () => SuggestSource | undefined;
  onView: (view: SuggestView | null) => void;
  onPicked?: (item: SuggestItem) => void;
}

const MIN_EMOJI = 2;

export function SuggestExtension(ctrl: SuggestController) {
  const make = (editor: Editor, char: string, kind: SuggestKind) => {
    let state: { items: SuggestItem[]; active: number; range: Range; query: string } | null = null;
    let rect: (() => DOMRect | null) | null = null;
    let editorRef: Editor | null = null;
    const insert = (item: SuggestItem) => {
      if (!state || !editorRef) return;
      editorRef
        .chain()
        .focus()
        .insertContentAt(state.range, [item.insert as never, { type: 'text', text: ' ' }])
        .run();
      ctrl.onPicked?.(item);
    };
    const emit = () => {
      if (!state) return ctrl.onView(null);
      const r = rect?.();
      ctrl.onView({
        listId: ctrl.listId,
        kind,
        query: state.query,
        items: state.items,
        activeIndex: state.active,
        anchor: r ? { left: r.left, top: r.top, bottom: r.bottom } : null,
        pick: (i) => {
          const it = state?.items[i];
          if (it) insert(it);
        },
        hover: (i) => {
          if (state) {
            state.active = i;
            emit();
          }
        },
      });
    };
    const itemsFor = (q: string) => {
      const src = ctrl.source();
      if (!src) return [];
      if (kind === 'emoji') return q.length < MIN_EMOJI ? [] : src.emoji(q);
      return kind === 'user' ? src.users(q) : src.channels(q);
    };
    return Suggestion<SuggestItem>({
      editor,
      char,
      pluginKey: new PluginKey(`weave-suggest-${kind}`),
      items: ({ query }) => itemsFor(query).slice(0, 8),
      command: ({ props }) => insert(props),
      render: () => ({
        onStart: (p) => {
          editorRef = p.editor;
          rect = p.clientRect ?? null;
          state = { items: p.items, active: 0, range: p.range, query: p.query };
          emit();
        },
        onUpdate: (p) => {
          rect = p.clientRect ?? null;
          state = {
            items: p.items,
            active: Math.min(state?.active ?? 0, Math.max(0, p.items.length - 1)),
            range: p.range,
            query: p.query,
          };
          emit();
        },
        onKeyDown: ({ event }) => {
          if (!state) return false;
          if (state.items.length === 0) {
            if (event.key !== 'Escape') return false;
            state = null;
            ctrl.onView(null);
            return true;
          }
          const n = state.items.length;
          if (event.key === 'ArrowDown') state.active = (state.active + 1) % n;
          else if (event.key === 'ArrowUp') state.active = (state.active - 1 + n) % n;
          else if (event.key === 'Enter' || event.key === 'Tab') {
            if (event.isComposing) return false; // 한글 조합 중 Enter는 조합 확정
            insert(state.items[state.active]!);
            return true;
          } else if (event.key === 'Escape') {
            state = null;
            ctrl.onView(null);
            return true;
          } else return false;
          emit();
          return true;
        },
        onExit: () => {
          state = null;
          ctrl.onView(null);
        },
      }),
    });
  };
  return Extension.create({
    name: 'weaveSuggest',
    // Enter 전송(weaveKeys)보다 먼저 키를 받는다
    priority: 1000,
    addProseMirrorPlugins() {
      return [
        make(this.editor, '@', 'user'),
        make(this.editor, '#', 'channel'),
        make(this.editor, ':', 'emoji'),
      ];
    },
  });
}
