import { describe, expect, it } from 'vitest';
import { Doc, docHasLinks, docToPlainText, textToDoc } from './doc.js';

const p = (...content: unknown[]) => ({ type: 'paragraph', content });

describe('MSG-02 메시지 문서 계약', () => {
  it('MSG-02 허용된 서식(굵게·기울임·취소선·코드·인용·리스트·코드블록)을 통과시킨다', () => {
    const doc = {
      type: 'doc',
      content: [
        p(
          { type: 'text', text: '굵게', marks: [{ type: 'bold' }] },
          { type: 'text', text: '코드', marks: [{ type: 'code' }] },
        ),
        { type: 'blockquote', content: [p({ type: 'text', text: '인용' })] },
        {
          type: 'bulletList',
          content: [{ type: 'listItem', content: [p({ type: 'text', text: '항목' })] }],
        },
        {
          type: 'codeBlock',
          attrs: { language: 'ts' },
          content: [{ type: 'text', text: 'const a = 1' }],
        },
      ],
    };
    expect(Doc.safeParse(doc).success).toBe(true);
  });

  it('MSG-02 모르는 노드(예: html, image)는 거절한다', () => {
    expect(
      Doc.safeParse({ type: 'doc', content: [{ type: 'html', content: '<script>' }] }).success,
    ).toBe(false);
    expect(
      Doc.safeParse({ type: 'doc', content: [p({ type: 'image', attrs: { src: 'x' } })] }).success,
    ).toBe(false);
  });

  it('MSG-02 javascript: 링크는 거절하고 http/https/mailto만 허용한다', () => {
    const link = (href: string) => ({
      type: 'doc',
      content: [p({ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href } }] })],
    });
    expect(Doc.safeParse(link('javascript:alert(1)')).success).toBe(false);
    expect(Doc.safeParse(link('JaVaScRiPt:alert(1)')).success).toBe(false);
    expect(Doc.safeParse(link('https://sae-a.com')).success).toBe(true);
    expect(Doc.safeParse(link('mailto:a@b.c')).success).toBe(true);
  });

  it('빈 문서는 거절한다', () => {
    expect(Doc.safeParse({ type: 'doc', content: [] }).success).toBe(false);
  });

  it('일반 텍스트로 바꿀 때 블록 사이에 줄바꿈을 넣고 서식은 버린다', () => {
    const doc = Doc.parse({
      type: 'doc',
      content: [
        p({ type: 'text', text: '첫 줄', marks: [{ type: 'bold' }] }),
        p({ type: 'text', text: '둘째 줄' }),
      ],
    });
    expect(docToPlainText(doc)).toBe('첫 줄\n둘째 줄');
  });

  it('링크 포함 여부를 판단한다 (has:link 검색용)', () => {
    expect(docHasLinks(textToDoc('링크 없음'))).toBe(false);
    expect(
      docHasLinks(
        Doc.parse({
          type: 'doc',
          content: [
            p({
              type: 'text',
              text: 'x',
              marks: [{ type: 'link', attrs: { href: 'https://a.b' } }],
            }),
          ],
        }),
      ),
    ).toBe(true);
  });

  it('textToDoc → docToPlainText는 원래 텍스트를 돌려준다', () => {
    expect(docToPlainText(textToDoc('안녕하세요\n반갑습니다'))).toBe('안녕하세요\n반갑습니다');
  });

  it('MSG-02 링크의 알려진 속성(href)만 남기고 onclick·target 같은 속성은 버린다', () => {
    const r = Doc.parse({
      type: 'doc',
      content: [
        p({
          type: 'text',
          text: 'x',
          marks: [
            {
              type: 'link',
              attrs: { href: 'https://a.b', onclick: 'alert(1)', target: '_self', class: 'x' },
            },
          ],
        }),
      ],
    });
    const mark = (r.content[0] as { content: Array<{ marks: unknown[] }> }).content[0]!.marks[0];
    expect(mark).toEqual({ type: 'link', attrs: { href: 'https://a.b' } });
  });

  it('MSG-02 너무 깊은 중첩은 거절한다 (검증 스택 넘침 방지)', () => {
    let node: unknown = { type: 'paragraph', content: [{ type: 'text', text: 'a' }] };
    for (let i = 0; i < 700; i++) node = { type: 'blockquote', content: [node] };
    expect(Doc.safeParse({ type: 'doc', content: [node] }).success).toBe(false);
  });

  it('MSG-02 글자 수는 적어도 직렬화 크기가 너무 크면 거절한다 (크기 증폭 방지)', () => {
    const empty = Array.from({ length: 2000 }, () => ({
      type: 'bulletList',
      content: Array.from({ length: 2 }, () => ({ type: 'listItem' })),
    }));
    expect(
      Doc.safeParse({ type: 'doc', content: [p({ type: 'text', text: 'a' }), ...empty] }).success,
    ).toBe(false);
  });

  it('보통 크기의 긴 메시지(40,000자)는 통과한다', () => {
    expect(Doc.safeParse(textToDoc('가'.repeat(40_000))).success).toBe(true);
  });
});
