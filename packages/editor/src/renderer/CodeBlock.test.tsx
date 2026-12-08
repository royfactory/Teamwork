import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { Doc } from '@weave/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { highlight } from './highlight.js';
import { MessageContent } from './MessageContent.js';

const L = {
  code: 'Code',
  copy: 'Copy',
  copied: 'Copied',
  privateChannel: '비공개 채널',
  unknownUser: '알 수 없는 사용자',
};

const codeDoc = (text: string, language: string | null) =>
  ({
    type: 'doc',
    content: [{ type: 'codeBlock', attrs: { language }, content: [{ type: 'text', text }] }],
  }) as Doc;

afterEach(cleanup);

describe('MSG-02 코드블록 구문 강조', () => {
  it('MSG-02 언어를 지정하면 토큰에 시맨틱 색 클래스를 입힌다', async () => {
    const { container } = render(
      <MessageContent labels={L} doc={codeDoc('const a = "x"; // 주석', 'ts')} />,
    );
    await waitFor(() => expect(container.querySelector('.text-code-keyword')).not.toBeNull());
    expect(container.querySelector('.text-code-keyword')?.textContent).toBe('const');
    expect(container.querySelector('.text-code-string')?.textContent).toBe('"x"');
    expect(container.querySelector('.text-code-comment')?.textContent).toBe('// 주석');
    expect(container.querySelector('code')?.textContent).toBe('const a = "x"; // 주석');
    expect(container.querySelector('pre')?.getAttribute('aria-label')).toBe('Code (ts)');
    // hljs 원래 클래스나 style 속성은 남기지 않는다(화이트리스트)
    expect(container.innerHTML).not.toContain('hljs');
    expect(container.innerHTML).not.toContain('style=');
  });

  it('MSG-02 언어가 없거나 모르는 언어면 그대로 글자만 보여준다', async () => {
    render(<MessageContent labels={L} doc={codeDoc('plain text', null)} />);
    expect(screen.getByText('plain text').tagName).toBe('CODE');
    // M9 가로 스크롤을 키보드로: pre에 포커스, 영역 이름
    expect(screen.getByRole('region', { name: 'Code' }).tabIndex).toBe(0);
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
    expect(highlight('x', 'no-such-lang')).toBeNull();
    expect(highlight('x', '')).toBeNull();
  });

  it('MSG-02 코드 안의 HTML은 강조 후에도 실행되지 않고 글자로 남는다 (XSS)', async () => {
    const { container } = render(
      <MessageContent
        labels={L}
        doc={codeDoc('<script>alert(1)</script><img src=x onerror=alert(1)>', 'html')}
      />,
    );
    await waitFor(() => expect(container.querySelector('.text-code-keyword')).not.toBeNull());
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('code')?.textContent).toBe(
      '<script>alert(1)</script><img src=x onerror=alert(1)>',
    );
  });
});
