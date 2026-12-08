import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Doc } from '@weave/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { toDoc } from './Composer.js';
import { ChannelLinkNode, cleanJson, EmojiNode, MentionNode } from './nodes.js';
import { SuggestExtension, type SuggestSource, type SuggestView } from './suggest.js';

const U = '0190f0b6-0000-7000-8000-000000000001';
let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

const source: SuggestSource = {
  users: (q) =>
    [
      {
        id: U,
        label: '김지은',
        insert: {
          type: 'mention' as const,
          attrs: { kind: 'user' as const, userId: U, label: '김지은' },
        },
      },
    ].filter((u) => u.label.includes(q)),
  channels: () => [],
  emoji: (q) =>
    [
      {
        id: 'smile',
        label: ':smile:',
        insert: { type: 'emoji' as const, attrs: { name: 'smile', char: '😄' } },
      },
    ].filter((e) => e.id.startsWith(q)),
};

const make = (onView: (v: SuggestView | null) => void) =>
  (editor = new Editor({
    extensions: [
      StarterKit,
      MentionNode,
      ChannelLinkNode,
      EmojiNode,
      SuggestExtension({ listId: 'l', source: () => source, onView }),
    ],
    content: '<p></p>',
  }));
const key = (e: Editor, k: string) =>
  e.view.someProp('handleKeyDown', (f) => f(e.view, new KeyboardEvent('keydown', { key: k })));

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('MSG-03 / MSG-04 자동완성', () => {
  it('MSG-03 @ 뒤 글자로 사람을 찾고 Enter로 멘션 노드를 넣는다 (계약 통과)', async () => {
    const st = { view: null as SuggestView | null };
    const e = make((v) => (st.view = v));
    e.commands.insertContent('@김');
    await tick();
    expect(st.view!.kind).toBe('user');
    expect(st.view!.items.map((i) => i.label)).toEqual(['김지은']);
    expect(key(e, 'Enter')).toBe(true);
    const doc = toDoc(e.getJSON());
    expect(doc).not.toBeNull();
    const para = (doc!.content[0] as { content: unknown[] }).content;
    expect(para[0]).toEqual({
      type: 'mention',
      attrs: { kind: 'user', userId: U, label: '김지은' },
    });
  });

  it('MSG-04 : 뒤 두 글자부터 이모지 제안, 저장할 때 표시용 char는 뺀다', async () => {
    const st = { view: null as SuggestView | null };
    const e = make((v) => (st.view = v));
    e.commands.insertContent(':s');
    await tick();
    expect(st.view?.items ?? []).toHaveLength(0);
    e.commands.insertContent('m');
    await tick();
    expect(st.view!.items).toHaveLength(1);
    key(e, 'Tab');
    const json = cleanJson(e.getJSON()) as { content: { content: unknown[] }[] };
    expect(json.content[0]!.content[0]).toEqual({ type: 'emoji', attrs: { name: 'smile' } });
    expect(Doc.safeParse(json).success).toBe(true);
  });

  it('Esc는 목록만 닫는다', async () => {
    const st = { view: null as SuggestView | null };
    const e = make((v) => (st.view = v));
    e.commands.insertContent('@김');
    await tick();
    expect(st.view).not.toBeNull();
    expect(key(e, 'Escape')).toBe(true);
    expect(st.view).toBeNull();
  });
});
