import { mergeAttributes, Node } from '@tiptap/core';

// MSG-03 / MSG-04 인라인 노드. JSON 모양은 @weave/shared Doc 계약(mention / channelLink / emoji)과 같다.
// 작성기 안에서는 작성 시점 이름(label)을 글자로 보여주고, 보낸 메시지는 렌더러가 ID로 현재 이름을 찾는다

const attr = (name: string) => ({
  default: null,
  parseHTML: (el: HTMLElement) => el.getAttribute(`data-${name}`),
  renderHTML: (a: Record<string, unknown>) => (a[name] ? { [`data-${name}`]: a[name] } : {}),
});

export const MentionNode = Node.create({
  name: 'mention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,
  addAttributes() {
    return { kind: attr('kind'), userId: attr('userId'), label: attr('label') };
  },
  parseHTML() {
    return [{ tag: 'span[data-kind]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const k = node.attrs.kind as string;
    const text = k === 'user' ? `@${node.attrs.label ?? ''}` : `@${k}`;
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        class: k === 'user' ? 'weave-mention' : 'weave-mention weave-broadcast',
        contenteditable: 'false',
      }),
      text,
    ];
  },
  renderText: ({ node }) =>
    node.attrs.kind === 'user' ? `@${node.attrs.label ?? ''}` : `@${node.attrs.kind}`,
});

export const ChannelLinkNode = Node.create({
  name: 'channelLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,
  addAttributes() {
    return { channelId: attr('channelId'), label: attr('label') };
  },
  parseHTML() {
    return [{ tag: 'span[data-channel-id]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, { class: 'weave-channel-link', contenteditable: 'false' }),
      `#${node.attrs.label ?? ''}`,
    ];
  },
  renderText: ({ node }) => `#${node.attrs.label ?? ''}`,
});

/** char는 작성기 표시용(저장하지 않는다). 계약 attrs는 name뿐 */
export const EmojiNode = Node.create({
  name: 'emoji',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,
  addAttributes() {
    return { name: attr('name'), char: { default: null, renderHTML: () => ({}) } };
  },
  parseHTML() {
    return [{ tag: 'span[data-name]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, { class: 'weave-emoji', contenteditable: 'false' }),
      (node.attrs.char as string | null) ?? `:${node.attrs.name}:`,
    ];
  },
  renderText: ({ node }) => (node.attrs.char as string | null) ?? `:${node.attrs.name}:`,
});

/**
 * Tiptap JSON 정리: 기본값 null인 속성과 표시용 속성(emoji.char)을 뺀다.
 * (계약은 label?: string 이라 null이면 통과하지 못한다)
 */
export function cleanJson(json: unknown): unknown {
  if (Array.isArray(json)) return json.map(cleanJson);
  if (!json || typeof json !== 'object') return json;
  const o = json as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === 'attrs' && v && typeof v === 'object') {
      const attrs: Record<string, unknown> = {};
      for (const [ak, av] of Object.entries(v as Record<string, unknown>)) {
        if (av === null || av === undefined) continue;
        if (o.type === 'emoji' && ak === 'char') continue;
        attrs[ak] = av;
      }
      out.attrs = attrs;
    } else out[k] = cleanJson(v);
  }
  return out;
}
