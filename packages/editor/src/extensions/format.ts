import { Extension, type Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';

// MSG-02 서식 툴바와 단축키. 툴바 UI는 앱(@weave/ui Toolbar)이 그리고, 여기서는 상태와 명령만 준다.

export type FormatKind =
  'bold' | 'italic' | 'strike' | 'code' | 'link' | 'bulletList' | 'orderedList' | 'codeBlock';
export const FORMAT_KINDS: FormatKind[] = [
  'bold',
  'italic',
  'strike',
  'link',
  'bulletList',
  'orderedList',
  'code',
  'codeBlock',
];
export type FormatState = Record<FormatKind, boolean>;

const SAFE_URL = /^(https?:|mailto:)/i;

/** 03 §14 Ctrl/Cmd+Shift+X 취소선. 굵게(Mod-B)·기울임(Mod-I)·코드(Mod-E)는 StarterKit 기본 단축키 */
export const WeaveFormatKeys = Extension.create({
  name: 'weaveFormatKeys',
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-x': ({ editor }) => editor.chain().focus().toggleStrike().run(),
    };
  },
});

const EMPTY: FormatState = {
  bold: false,
  italic: false,
  strike: false,
  code: false,
  link: false,
  bulletList: false,
  orderedList: false,
  codeBlock: false,
};

/** 툴바 눌림 상태(aria-pressed). 선택이 바뀔 때만 다시 그린다 */
export function useFormatState(editor: Editor | null): FormatState {
  return (
    useEditorState({
      editor,
      selector: ({ editor: e }) =>
        e
          ? (Object.fromEntries(FORMAT_KINDS.map((k) => [k, e.isActive(k)])) as FormatState)
          : EMPTY,
    }) ?? EMPTY
  );
}

export function toggleFormat(editor: Editor, kind: Exclude<FormatKind, 'link'>): void {
  const c = editor.chain().focus();
  switch (kind) {
    case 'bold':
      c.toggleBold().run();
      break;
    case 'italic':
      c.toggleItalic().run();
      break;
    case 'strike':
      c.toggleStrike().run();
      break;
    case 'code':
      c.toggleCode().run();
      break;
    case 'bulletList':
      c.toggleBulletList().run();
      break;
    case 'orderedList':
      c.toggleOrderedList().run();
      break;
    case 'codeBlock':
      c.toggleCodeBlock().run();
      break;
  }
}

/**
 * 사용자가 입력한 링크 주소를 정리한다 (MSG-02: http, https, mailto만).
 * 스킴이 없으면 https://를 붙이고(예: sae-a.com), 다른 스킴(javascript: 등)이면 null.
 */
export function normalizeLinkInput(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (SAFE_URL.test(v)) return v;
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return null;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return `mailto:${v}`;
  if (/^[^\s/]+\.[^\s]+$/.test(v)) return `https://${v}`;
  return null;
}

/** 지금 커서가 있는 링크 주소 (편집 대화상자 기본값) */
export function currentLink(editor: Editor): string {
  return (editor.getAttributes('link').href as string | undefined) ?? '';
}

/**
 * 선택 영역(또는 커서가 있는 링크)에 링크를 건다. href가 빈 값이면 링크를 지운다.
 * 선택한 글자가 없으면 주소를 글자로 넣는다. 허용하지 않는 주소면 false.
 */
export function applyLink(editor: Editor, raw: string): boolean {
  if (!raw.trim()) {
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
    return true;
  }
  const href = normalizeLinkInput(raw);
  if (!href) return false;
  const { empty } = editor.state.selection;
  if (empty && !editor.isActive('link')) {
    editor
      .chain()
      .focus()
      .insertContent({ type: 'text', text: raw.trim(), marks: [{ type: 'link', attrs: { href } }] })
      .run();
  } else {
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
  }
  return true;
}
