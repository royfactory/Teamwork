import { Extension } from '@tiptap/core';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Doc, docToPlainText, LIMITS } from '@weave/shared';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { WeaveFormatKeys } from './format.js';
import { ChannelLinkNode, cleanJson, EmojiNode, MentionNode } from './nodes.js';
import {
  SuggestExtension,
  type SuggestItem,
  type SuggestSource,
  type SuggestView,
} from './suggest.js';

// 메시지 작성기 (MSG-01, MSG-02). 서식은 Markdown 입력 규칙을 따른다:
// **굵게** *기울임* ~~취소선~~ `코드` ``` 코드블록, > 인용, - 리스트, 1. 번호 리스트

export interface ComposerProps {
  placeholder: string;
  ariaLabel: string;
  initialContent?: Doc | null;
  disabled?: boolean;
  /** Enter. 빈 메시지면 부르지 않는다. true를 돌려주면 입력창을 비운다 */
  onSubmit: (doc: Doc) => boolean | void;
  /** Esc (편집 취소 등) */
  onCancel?: () => void;
  /** 비어 있는 입력창에서 ↑ (마지막 메시지 편집, MSG-05) */
  onArrowUpEmpty?: () => void;
  /**
   * 내용이 바뀔 때. problem='tooComplex'면 글자는 있지만 문서 계약(크기·깊이·노드 수 상한, MSG-02)을
   * 넘어 보낼 수 없다는 뜻이다. 사용자에게 알리고 전송을 막는다
   */
  onChange?: (doc: Doc | null, length: number, problem?: ComposerProblem) => void;
  autoFocus?: boolean;
  editorRef?: (editor: Editor | null) => void;
  /** MSG-03/04 `@` `#` `:` 자동완성 항목 (앱이 계산한다). 없으면 자동완성을 쓰지 않는다 */
  suggest?: SuggestSource;
  /** 자동완성 목록 UI (앱이 @weave/ui Autocomplete로 그린다). null이면 닫힘 */
  renderSuggestions?: (view: SuggestView | null) => ReactNode;
  /** 자동완성으로 무언가를 넣었을 때 (비멤버 멘션 안내 등) */
  onSuggestPicked?: (item: SuggestItem) => void;
  /** 사용자가 직접 입력했을 때 (PRES-02 입력 중 신호) */
  onUserInput?: () => void;
  /** 저장된 문서(임시 저장·편집)의 :이모지:를 글자로 보여줄 때 */
  emojiChar?: (name: string) => string | undefined;
  /** FILE-01 붙여넣기·끌어다 놓은 파일 (스크린샷 포함). 있으면 에디터가 파일을 받지 않고 넘긴다 */
  onFiles?: (files: File[]) => void;
  /** FILE-01 첨부가 있으면 본문 없이도 Enter로 보낸다 (빈 문단 하나, 04 §6.2) */
  allowEmptySubmit?: boolean;
}

/** 파일만 보낼 때의 본문: 빈 문단 하나 (SendMessageBody 계약) */
export const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] } as unknown as Doc;

/** 문서 안 emoji 노드에 표시용 char를 붙인다 (저장할 때 cleanJson이 다시 뺀다) */
function withEmojiChars(doc: unknown, emojiChar?: (name: string) => string | undefined): unknown {
  if (!emojiChar) return doc;
  const walk = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(walk);
    if (!n || typeof n !== 'object') return n;
    const o = n as { type?: string; attrs?: { name?: string }; content?: unknown };
    if (o.type === 'emoji' && o.attrs?.name)
      return { ...o, attrs: { ...o.attrs, char: emojiChar(o.attrs.name) ?? null } };
    return o.content ? { ...o, content: walk(o.content) } : o;
  };
  return walk(doc);
}

export type ComposerProblem = 'tooComplex';

/** 보낼 수 없는 이유: 글자는 있는데 계약(Doc)을 통과하지 못하면 tooComplex */
export function composerProblem(editor: Editor): ComposerProblem | undefined {
  if (!editor.getText().trim()) return undefined;
  return Doc.safeParse(cleanJson(editor.getJSON())).success ? undefined : 'tooComplex';
}

/** Tiptap JSON → 계약(Doc)으로 정리. 알 수 없는 속성(링크 target·rel 등)은 버린다. 계약을 통과하지 못하면 null */
export function toDoc(json: unknown): Doc | null {
  const r = Doc.safeParse(cleanJson(json));
  if (!r.success) return null;
  return docToPlainText(r.data).length > 0 ? r.data : null;
}

/** 글자 수 (MSG-01 40,000자 기준). 서로게이트 쌍(이모지)은 한 글자로 센다 */
export const docLength = (doc: Doc | null) => (doc ? [...docToPlainText(doc)].length : 0);

/**
 * Enter와 전송 버튼이 같이 쓰는 전송 처리 (MSG-01).
 * 비었거나 40,000자를 넘으면 보내지 않는다. onSubmit이 false가 아니면 입력창을 비운다.
 */
export function submitComposer(
  editor: Editor,
  onSubmit: (doc: Doc) => boolean | void,
  allowEmpty = false,
): boolean {
  let doc = toDoc(editor.getJSON());
  if (!doc && allowEmpty && !editor.getText().trim()) doc = EMPTY_DOC;
  if (!doc || docLength(doc) > LIMITS.messageMaxLength) return false;
  const clear = onSubmit(doc);
  if (clear !== false) editor.commands.clearContent(true);
  return true;
}

export function Composer({
  placeholder,
  ariaLabel,
  initialContent,
  disabled,
  onSubmit,
  onCancel,
  onArrowUpEmpty,
  onChange,
  autoFocus,
  editorRef,
  suggest,
  renderSuggestions,
  onSuggestPicked,
  onUserInput,
  emojiChar,
  onFiles,
  allowEmptySubmit,
}: ComposerProps) {
  const handlers = useRef({
    onSubmit,
    onCancel,
    onArrowUpEmpty,
    onChange,
    suggest,
    onSuggestPicked,
    onUserInput,
    onFiles,
    allowEmptySubmit,
  });
  handlers.current = {
    onSubmit,
    onCancel,
    onArrowUpEmpty,
    onChange,
    suggest,
    onSuggestPicked,
    onUserInput,
    onFiles,
    allowEmptySubmit,
  };
  const [view, setView] = useState<SuggestView | null>(null);
  const listId = `weave-suggest-${useId().replace(/:/g, '')}`;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        horizontalRule: false,
        underline: false,
        link: {
          autolink: true,
          linkOnPaste: true,
          openOnClick: false,
          protocols: ['http', 'https', 'mailto'],
          defaultProtocol: 'https',
          isAllowedUri: (url) => /^(https?:|mailto:)/i.test(url),
        },
      }),
      Placeholder.configure({ placeholder }),
      WeaveFormatKeys,
      MentionNode,
      ChannelLinkNode,
      EmojiNode,
      SuggestExtension({
        listId,
        source: () => handlers.current.suggest,
        onView: setView,
        onPicked: (it) => handlers.current.onSuggestPicked?.(it),
      }),
      Extension.create({
        name: 'weaveKeys',
        addKeyboardShortcuts() {
          return {
            Enter: ({ editor }) => {
              // 한글 IME 조합 중 Enter는 전송하지 않는다 (MSG-01)
              if (editor.view.composing) return false;
              // 코드블록·리스트 안에서는 줄바꿈 (Shift 없이도)
              if (editor.isActive('codeBlock') || editor.isActive('listItem')) return false;
              submitComposer(
                editor,
                (doc) => handlers.current.onSubmit(doc),
                handlers.current.allowEmptySubmit,
              );
              return true;
            },
            'Shift-Enter': ({ editor }) =>
              editor.commands.first(({ commands }) => [
                () => commands.newlineInCode(),
                () => commands.splitListItem('listItem'),
                () => commands.splitBlock(),
              ]),
            Escape: () => {
              handlers.current.onCancel?.();
              return !!handlers.current.onCancel;
            },
            ArrowUp: ({ editor }) => {
              if (!editor.isEmpty || !handlers.current.onArrowUpEmpty) return false;
              handlers.current.onArrowUpEmpty();
              return true;
            },
          };
        },
      }),
    ],
    content: initialContent ? (withEmojiChars(initialContent, emojiChar) as Doc) : '',
    editable: !disabled,
    autofocus: autoFocus ? 'end' : false,
    editorProps: {
      attributes: {
        'aria-label': ariaLabel,
        'aria-multiline': 'true',
        role: 'textbox',
        class:
          'weave-composer min-h-[22px] max-h-[50vh] overflow-y-auto px-3 py-2 focus:outline-none',
      },
      // FILE-01 붙여넣은 파일(스크린샷)·끌어다 놓은 파일은 첨부로 넘긴다
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (!files.length || !handlers.current.onFiles) return false;
        handlers.current.onFiles(files);
        return true;
      },
      handleDrop: (_view, event) => {
        const files = Array.from((event as DragEvent).dataTransfer?.files ?? []);
        if (!files.length || !handlers.current.onFiles) return false;
        event.preventDefault();
        handlers.current.onFiles(files);
        return true;
      },
    },
    onUpdate: ({ editor, transaction }) => {
      if (transaction.docChanged && !transaction.getMeta('preventUpdate'))
        handlers.current.onUserInput?.();
      const json = editor.getJSON();
      const doc = toDoc(json);
      handlers.current.onChange?.(doc, docLength(doc), doc ? undefined : composerProblem(editor));
    },
  });

  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [editor, disabled]);
  useEffect(() => {
    editorRef?.(editor);
    return () => editorRef?.(null);
  }, [editor, editorRef]);

  // 자동완성이 열려 있으면 입력창이 목록 항목을 가리킨다 (combobox 패턴)
  useEffect(() => {
    // 뷰가 붙기 전(첫 렌더)에는 view.dom을 읽으면 Tiptap이 예외를 던진다
    let dom: HTMLElement | undefined;
    try {
      dom = editor && !editor.isDestroyed ? (editor.view.dom as HTMLElement) : undefined;
    } catch {
      dom = undefined;
    }
    if (!dom) return;
    // 목록이 열려 있는 동안: aria-autocomplete=list + aria-controls. 항목이 있을 때만 activedescendant.
    // (aria-expanded는 textbox 역할에서 쓸 수 없어 두지 않는다. 역할을 combobox로 바꾸면 입력창 이름 찾기가 바뀐다)
    if (view) {
      dom.setAttribute('aria-autocomplete', 'list');
      if (view.items.length) {
        dom.setAttribute('aria-controls', view.listId);
        dom.setAttribute('aria-activedescendant', `${view.listId}-${view.activeIndex}`);
      } else {
        dom.removeAttribute('aria-controls');
        dom.removeAttribute('aria-activedescendant');
      }
    } else {
      dom.removeAttribute('aria-autocomplete');
      dom.removeAttribute('aria-controls');
      dom.removeAttribute('aria-activedescendant');
    }
  }, [editor, view]);

  return (
    <>
      <EditorContent editor={editor} />
      {renderSuggestions?.(view)}
    </>
  );
}
export type { Editor };
