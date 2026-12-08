import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Doc } from '@weave/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessageContent } from './MessageContent.js';

const L = {
  code: 'Code',
  copy: 'Copy',
  copied: 'Copied',
  privateChannel: '비공개 채널',
  unknownUser: '알 수 없는 사용자',
};

afterEach(cleanup);
const U = '0190f0b6-0000-7000-8000-000000000001';
const ME = '0190f0b6-0000-7000-8000-000000000002';
const C = '0190f0b6-0000-7000-8000-0000000000c1';
const doc = (...content: unknown[]) =>
  ({ type: 'doc', content: [{ type: 'paragraph', content }] }) as Doc;

describe('MSG-03 / MSG-04 인라인 노드 렌더링', () => {
  it('MSG-03 멘션은 ID로 지금 이름을 찾고, 못 찾으면 "알 수 없는 사용자" (저장된 label을 믿지 않는다)', () => {
    const names: Record<string, string> = { [U]: '김지은(새 이름)' };
    render(
      <MessageContent
        labels={L}
        doc={doc(
          { type: 'mention', attrs: { kind: 'user', userId: U, label: '옛 이름' } },
          { type: 'text', text: ' ' },
          {
            type: 'mention',
            attrs: {
              kind: 'user',
              userId: '0190f0b6-0000-7000-8000-00000000000f',
              label: '나간 사람',
            },
          },
        )}
        resolve={{ userName: (id) => names[id] }}
      />,
    );
    expect(screen.getByText('@김지은(새 이름)')).toBeTruthy();
    // 보안: 찾지 못한 사용자는 저장된 label이 아니라 "알 수 없는 사용자"
    expect(screen.getByText('@알 수 없는 사용자')).toBeTruthy();
    expect(screen.queryByText('@나간 사람')).toBeNull();
  });

  it('MSG-03 나를 멘션한 칩은 강조, @channel·@here는 amber 칩', () => {
    const { container } = render(
      <MessageContent
        labels={L}
        doc={doc(
          { type: 'mention', attrs: { kind: 'user', userId: ME, label: '나' } },
          { type: 'mention', attrs: { kind: 'channel' } },
          { type: 'mention', attrs: { kind: 'here' } },
        )}
        resolve={{ meId: ME, userName: () => '나' }}
      />,
    );
    expect(container.querySelector('[data-mention="user"]')!.className).toContain('bg-mention-bar');
    expect(container.querySelector('[data-mention="channel"]')!.textContent).toBe('@channel');
    expect(container.querySelector('[data-mention="here"]')!.className).toContain('bg-broadcast');
  });

  it('MSG-04 채널 링크: 접근할 수 있으면 지금 이름(누르면 이동), 없으면 "비공개 채널"', () => {
    const onChannel = vi.fn();
    const { rerender, container } = render(
      <MessageContent
        labels={L}
        doc={doc({ type: 'channelLink', attrs: { channelId: C, label: 'old' } })}
        resolve={{
          channel: () => ({ name: 'dev' }),
          onChannel,
          channelHref: (id) => `/base/w/x/c/${id}`,
        }}
      />,
    );
    const link = screen.getByRole('link', { name: '#dev' });
    expect(link.getAttribute('href')).toBe(`/base/w/x/c/${C}`);
    fireEvent.click(link);
    expect(onChannel).toHaveBeenCalledWith(C);
    fireEvent.click(link, { ctrlKey: true }); // 새 탭은 브라우저에 맡긴다
    expect(onChannel).toHaveBeenCalledTimes(1);
    rerender(
      <MessageContent
        labels={L}
        doc={doc({ type: 'channelLink', attrs: { channelId: C, label: '비밀' } })}

        resolve={{ channel: () => null }}
      />,
    );
    expect(container.textContent).toBe('#비공개 채널');
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.textContent).not.toContain('비밀'); // 저장된 이름도 드러내지 않는다
  });

  it('MSG-04 :이모지:는 글자로, 모르면 원문 그대로', () => {
    const { container } = render(
      <MessageContent
        labels={L}
        doc={doc(
          { type: 'emoji', attrs: { name: 'smile' } },
          { type: 'emoji', attrs: { name: 'unknown_x' } },
        )}
        resolve={{ emoji: (n) => (n === 'smile' ? '😄' : undefined) }}
      />,
    );
    expect(screen.getByRole('img', { name: ':smile:' }).textContent).toBe('😄');
    expect(container.textContent).toContain(':unknown_x:');
  });

  it('MSG-04 채널을 찾지 못하면(resolve 없음) 저장된 label 대신 "비공개 채널"', () => {
    const { container } = render(
      <MessageContent
        labels={L}
        doc={doc({ type: 'channelLink', attrs: { channelId: C, label: '가짜-이름' } })}
      />,
    );
    expect(container.textContent).toBe('#비공개 채널');
  });

  it('MSG-02 멘션 label에 HTML이 있어도 글자로 나온다 (XSS)', () => {
    const { container } = render(
      <MessageContent
        labels={L}
        doc={doc({
          type: 'mention',
          attrs: { kind: 'user', userId: U, label: '<img src=x onerror=alert(1)>' },
        })}
      />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).not.toContain('<img'); // label을 아예 쓰지 않는다
  });
});
