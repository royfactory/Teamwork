import { z } from 'zod';
import { LIMITS } from '../constants/limits.js';

// 메시지 본문(Tiptap JSON)의 계약 (MSG-02). 허용된 노드와 마크만 통과시킨다(화이트리스트).
// 렌더러(@weave/editor)와 서버가 같은 규칙을 쓴다.

const SAFE_URL = /^(https?:|mailto:)/i;

/**
 * 이모지 단축 이름 (MSG-04 본문 이모지, MSG-07 리액션, PRES-03 상태 이모지가 같이 쓴다).
 * 영소문자·숫자·`_+-` 1~64자, 피부톤은 `thumbsup::skin-tone-2` 형식 (05 §3.4 reactions.emoji)
 */
export const EMOJI_SHORTCODE = /^[a-z0-9_+-]{1,64}(::skin-tone-[2-6])?$/;
export const EmojiShortcode = z.string().regex(EMOJI_SHORTCODE, '이모지 이름이 올바르지 않습니다');

/** 멘션·채널 링크의 작성 시점 이름. 렌더러는 ID로 현재 이름을 찾고, 못 찾을 때만 이 값을 쓴다 (MSG-03) */
const Label = z.string().max(LIMITS.mentionLabelMaxLength).optional();

/** MSG-03 멘션 대상: 사용자 / @channel / @here */
export const MentionAttrs = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), userId: z.uuid(), label: Label }),
  z.object({ kind: z.literal('channel') }),
  z.object({ kind: z.literal('here') }),
]);
export type MentionAttrs = z.infer<typeof MentionAttrs>;

export const Mark = z.discriminatedUnion('type', [
  z.object({ type: z.literal('bold') }),
  z.object({ type: z.literal('italic') }),
  z.object({ type: z.literal('strike') }),
  z.object({ type: z.literal('code') }),
  z.object({
    type: z.literal('link'),
    attrs: z.object({
      href: z.string().max(2048).regex(SAFE_URL, 'http, https, mailto 링크만 허용합니다'),
    }),
  }),
]);
export type Mark = z.infer<typeof Mark>;

export type DocNode =
  | { type: 'text'; text: string; marks?: Mark[] }
  | { type: 'hardBreak' }
  | { type: 'paragraph'; content?: DocNode[] }
  | { type: 'blockquote'; content?: DocNode[] }
  | { type: 'bulletList'; content?: DocNode[] }
  | { type: 'orderedList'; attrs?: { start?: number }; content?: DocNode[] }
  | { type: 'listItem'; content?: DocNode[] }
  | { type: 'codeBlock'; attrs?: { language?: string | null }; content?: DocNode[] }
  /** MSG-03 인라인 멘션. 표시 이름은 렌더링할 때 userId로 찾는다 */
  | { type: 'mention'; attrs: MentionAttrs }
  /** MSG-04 채널 링크. 접근 권한이 없으면 "비공개 채널"로 표시한다 */
  | { type: 'channelLink'; attrs: { channelId: string; label?: string | undefined } }
  /** MSG-04 본문 이모지 (`:smile:`) */
  | { type: 'emoji'; attrs: { name: string } };

const children = (): z.ZodType<DocNode[]> => z.array(Node).max(2000);

export const Node: z.ZodType<DocNode> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.object({
      type: z.literal('text'),
      text: z.string().min(1),
      marks: z.array(Mark).max(10).optional(),
    }),
    z.object({ type: z.literal('hardBreak') }),
    z.object({ type: z.literal('paragraph'), content: children().optional() }),
    z.object({ type: z.literal('blockquote'), content: children().optional() }),
    z.object({ type: z.literal('bulletList'), content: children().optional() }),
    z.object({
      type: z.literal('orderedList'),
      attrs: z
        .object({ start: z.number().int().min(0).optional() })

        .optional(),
      content: children().optional(),
    }),
    z.object({ type: z.literal('listItem'), content: children().optional() }),
    z.object({ type: z.literal('mention'), attrs: MentionAttrs }),
    z.object({
      type: z.literal('channelLink'),
      attrs: z.object({ channelId: z.uuid(), label: Label }),
    }),
    z.object({ type: z.literal('emoji'), attrs: z.object({ name: EmojiShortcode }) }),
    z.object({
      type: z.literal('codeBlock'),
      attrs: z
        .object({ language: z.string().max(32).nullable().optional() })

        .optional(),
      content: children().optional(),
    }),
  ]),
) as z.ZodType<DocNode>;

// 속성은 알려진 키만 남기고 나머지는 버린다(z.object 기본 동작). Tiptap이 붙이는 target·rel·class 등은 저장되지 않는다
// 깊이·노드 수·직렬화 크기 상한은 파싱 전에 검사한다 (깊은 중첩으로 검증 스택이 넘치는 것도 막는다)
function measure(v: unknown, depth: number, acc: { nodes: number; maxDepth: number }): void {
  if (acc.nodes > LIMITS.messageDocMaxNodes || depth > LIMITS.messageDocMaxDepth) return;
  acc.nodes += 1;
  acc.maxDepth = Math.max(acc.maxDepth, depth);
  const content = (v as { content?: unknown })?.content;
  if (Array.isArray(content)) for (const c of content) measure(c, depth + 1, acc);
}

export const Doc = z
  .unknown()
  .superRefine((v, ctx) => {
    let size: number;
    try {
      size = JSON.stringify(v)?.length ?? 0;
    } catch {
      ctx.addIssue({ code: 'custom', message: '문서를 읽을 수 없습니다' });
      return;
    }
    if (size > LIMITS.messageDocMaxChars)
      ctx.addIssue({ code: 'custom', message: '메시지가 너무 큽니다' });
    const acc = { nodes: 0, maxDepth: 0 };
    measure(v, 1, acc);
    if (acc.maxDepth > LIMITS.messageDocMaxDepth - 1 || acc.nodes > LIMITS.messageDocMaxNodes)
      ctx.addIssue({ code: 'custom', message: '메시지 구조가 너무 복잡합니다' });
  })
  .pipe(z.object({ type: z.literal('doc'), content: z.array(Node).min(1).max(2000) }));
export type Doc = z.infer<typeof Doc>;

const BLOCKS = new Set(['paragraph', 'blockquote', 'codeBlock', 'listItem']);

/** 검색·알림 미리보기용 일반 텍스트 (05 §3.4 content_text). 블록 사이는 줄바꿈 */
export function docToPlainText(doc: Doc): string {
  const out: string[] = [];
  const walk = (nodes: DocNode[] | undefined) => {
    for (const n of nodes ?? []) {
      if (n.type === 'text') out.push(n.text);
      else if (n.type === 'hardBreak') out.push('\n');
      else if (n.type === 'mention')
        out.push(n.attrs.kind === 'user' ? `@${n.attrs.label ?? ''}` : `@${n.attrs.kind}`);
      else if (n.type === 'channelLink') out.push(`#${n.attrs.label ?? ''}`);
      else if (n.type === 'emoji') out.push(`:${n.attrs.name}:`);
      else {
        walk(n.content);
        if (BLOCKS.has(n.type)) out.push('\n');
      }
    }
  };
  walk(doc.content);
  return out
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function docHasLinks(doc: Doc): boolean {
  const walk = (nodes: DocNode[] | undefined): boolean =>
    (nodes ?? []).some((n) =>
      n.type === 'text'
        ? (n.marks ?? []).some((m) => m.type === 'link')
        : 'content' in n && walk(n.content),
    );
  return walk(doc.content);
}

/** MSG-03 문서 안의 멘션 (05 message_mentions, 알림 대상 계산, "나를 멘션한 메시지" 강조) */
export interface DocMentions {
  /** 중복 제거, 나온 순서 */
  userIds: string[];
  channel: boolean;
  here: boolean;
}

export function docMentions(doc: Doc): DocMentions {
  const users = new Set<string>();
  const out: DocMentions = { userIds: [], channel: false, here: false };
  const walk = (nodes: DocNode[] | undefined) => {
    for (const n of nodes ?? []) {
      if (n.type === 'mention') {
        if (n.attrs.kind === 'user') users.add(n.attrs.userId);
        else out[n.attrs.kind] = true;
      } else if ('content' in n) walk(n.content);
    }
  };
  walk(doc.content);
  out.userIds = [...users];
  return out;
}

/** MSG-05 편집: 이전 문서에 없던 멘션만 (새로 추가된 멘션에만 알린다) */
export function addedMentions(before: Doc | null, after: Doc): DocMentions {
  const a = docMentions(after);
  if (!before) return a;
  const b = docMentions(before);
  return {
    userIds: a.userIds.filter((u) => !b.userIds.includes(u)),
    channel: a.channel && !b.channel,
    here: a.here && !b.here,
  };
}

/** MSG-04 문서 안의 채널 링크 ID (렌더링 전에 접근 가능 여부를 한 번에 확인할 때) */
export function docChannelLinks(doc: Doc): string[] {
  const ids = new Set<string>();
  const walk = (nodes: DocNode[] | undefined) => {
    for (const n of nodes ?? []) {
      if (n.type === 'channelLink') ids.add(n.attrs.channelId);
      else if ('content' in n) walk(n.content);
    }
  };
  walk(doc.content);
  return [...ids];
}

/** 평문 → 문서. 시스템 기본값, 테스트, 붙여넣기 대체용 */
export function textToDoc(text: string): Doc {
  return {
    type: 'doc',
    content: text.split('\n').map((line) => ({
      type: 'paragraph' as const,
      ...(line ? { content: [{ type: 'text' as const, text: line }] } : {}),
    })),
  };
}
