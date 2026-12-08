import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Doc } from '@weave/shared';
import { MessageContent } from './MessageContent.js';

const L = {
  code: 'Code',
  copy: 'Copy',
  copied: 'Copied',
  privateChannel: '비공개 채널',
  unknownUser: '알 수 없는 사용자',
};

const html = (doc: unknown) =>
  render(<MessageContent labels={L} doc={doc as Doc} />).container.innerHTML;
const p = (...content: unknown[]) => ({ type: 'doc', content: [{ type: 'paragraph', content }] });

describe('MSG-02 메시지 렌더러 (XSS)', () => {
  it('MSG-02 텍스트 안의 HTML은 실행되지 않고 글자로 보인다', () => {
    const out = html(
      p({ type: 'text', text: '<img src=x onerror=alert(1)><script>alert(1)</script>' }),
    );
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<script');
    expect(out).toContain('&lt;script&gt;');
  });

  it('MSG-02 javascript: 링크는 링크로 만들지 않는다 (서버 검증을 건너뛴 데이터 방어)', () => {
    const out = html(
      p({
        type: 'text',
        text: 'click',
        marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
      }),
    );
    expect(out).not.toContain('href');
    expect(out).toContain('click');
  });

  it('MSG-02 링크는 새 탭으로 열고 noopener noreferrer를 붙인다', () => {
    const out = html(
      p({
        type: 'text',
        text: '세아',
        marks: [{ type: 'link', attrs: { href: 'https://sae-a.com' } }],
      }),
    );
    expect(out).toContain('href="https://sae-a.com"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
  });

  it('MSG-02 모르는 노드는 구조를 버리고 글자만 보여준다', () => {
    const out = html({
      type: 'doc',
      content: [
        {
          type: 'iframe',
          attrs: { src: 'https://evil' },
          content: [{ type: 'text', text: '안전' }],
        },
      ],
    });
    expect(out).not.toContain('iframe');
    expect(out).toContain('안전');
  });

  it('MSG-02 굵게·기울임·취소선·코드·인용·리스트·코드블록을 그린다', () => {
    const out = html({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'b', marks: [{ type: 'bold' }] },
            { type: 'text', text: 'i', marks: [{ type: 'italic' }] },
            { type: 'text', text: 's', marks: [{ type: 'strike' }] },
            { type: 'text', text: 'c', marks: [{ type: 'code' }] },
          ],
        },
        {
          type: 'blockquote',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'q' }] }],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'li' }] }],
            },
          ],
        },
        { type: 'codeBlock', content: [{ type: 'text', text: 'x = 1' }] },
      ],
    });
    for (const tag of ['<strong', '<em>', '<s>', '<code', '<blockquote', '<ul', '<li>', '<pre'])
      expect(out).toContain(tag);
  });
});
