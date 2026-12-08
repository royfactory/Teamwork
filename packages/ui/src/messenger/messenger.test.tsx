import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MessageItem } from './MessageItem.js';
import { SidebarSection } from './SidebarSection.js';
import { WorkspaceRailItem } from './WorkspaceRailItem.js';

const rail = (p: Partial<Parameters<typeof WorkspaceRailItem>[0]> = {}) => (
  <WorkspaceRailItem
    name="세아상역"
    href="/w/1"
    label="세아상역"
    title="세아상역 (Ctrl+1)"
    active={false}
    hasUnread={false}
    mentionCount={0}
    {...p}
  />
);

describe('WS-02 WorkspaceRailItem', () => {
  it('WS-02 안 읽음이면 점을, 멘션이 있으면 숫자 뱃지(99+)를 보여준다', () => {
    const { rerender } = render(rail());
    expect(screen.queryByTestId('rail-unread-dot')).toBeNull();
    rerender(rail({ hasUnread: true, mentionCount: 120, label: '세아상역, 멘션 120개' }));
    expect(screen.getByTestId('rail-unread-dot')).toBeInTheDocument();
    expect(screen.getByText('99+')).toHaveAttribute('aria-hidden', 'true'); // 이름은 링크 label이 말한다
    expect(screen.getByRole('link', { name: '세아상역, 멘션 120개' })).toBeInTheDocument();
  });
  it('WS-02 활성 워크스페이스는 aria-current=page이고 점 대신 막대를 쓴다', () => {
    render(rail({ active: true, hasUnread: true, label: '세아상역, 안 읽음' }));
    expect(screen.getByRole('link', { name: '세아상역, 안 읽음' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.queryByTestId('rail-unread-dot')).toBeNull();
  });
});

describe('CH-08 SidebarSection', () => {
  it('CH-08 제목 버튼이 aria-expanded로 접힘 상태를 알리고 누르면 onToggle', () => {
    const fn = vi.fn();
    render(
      <SidebarSection title="채널" collapsed onToggle={fn}>
        <p>목록</p>
      </SidebarSection>,
    );
    const btn = screen.getByRole('button', { name: '채널' });
    expect(btn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('region', { name: '채널' })).toBeInTheDocument();
    fireEvent.click(btn);
    expect(fn).toHaveBeenCalledOnce();
  });
});

describe('MSG-05 / MSG-09 MessageItem', () => {
  const base = {
    userId: 'u',
    authorName: '김지은',
    grouped: false,
    time: '오후 3:20',
    timeTitle: 't',
  };
  it('MSG-05 (편집됨)은 키보드로 포커스해 편집 시각 툴팁을 볼 수 있다', async () => {
    render(
      <MessageItem {...base} edited="(편집됨)" editedTitle="편집: 12월 8일 오후 3:21">
        본문
      </MessageItem>,
    );
    const edited = screen.getByText('(편집됨)');
    expect(edited).toHaveAttribute('tabindex', '0');
  });
  it('MSG-09 강조 상태를 data-highlighted로 노출한다', () => {
    const { container, rerender } = render(
      <MessageItem {...base} highlighted>
        본문
      </MessageItem>,
    );
    expect(container.querySelector('[data-highlighted="true"]')).not.toBeNull();
    rerender(<MessageItem {...base}>본문</MessageItem>);
    expect(container.querySelector('[data-highlighted="true"]')).toBeNull();
  });
});

describe('CH-08 SidebarItem', () => {
  it('CH-08 음소거한 대화방은 안 읽음이어도 굵게 표시하지 않고, 음소거 아이콘과 문구를 붙인다', async () => {
    const { SidebarItem } = await import('./SidebarItem.js');
    render(
      <SidebarItem
        icon="#"
        label="잡담"
        href="/x"
        unread
        muted
        mentionLabel="멘션"
        mutedLabel="음소거됨"
      />,
    );
    const link = screen.getByRole('link', { name: /잡담.*음소거됨/ });
    expect(link).toHaveAttribute('data-unread', 'false');
  });
  it('CH-08 음소거여도 멘션이 있으면 굵게, 안 읽음 문구와 멘션 문구를 이름에 넣는다', async () => {
    const { SidebarItem } = await import('./SidebarItem.js');
    render(
      <SidebarItem
        icon="#"
        label="잡담"
        href="/x"
        unread
        muted
        mentionCount={2}
        mentionLabel="멘션 2개"
        unreadLabel="안 읽음"
        mutedLabel="음소거됨"
      />,
    );
    const link = screen.getByRole('link', { name: /잡담.*음소거됨.*멘션 2개/ });
    expect(link).toHaveAccessibleDescription('안 읽음'); // 이름은 그대로, 안 읽음은 설명으로
    expect(link).toHaveAttribute('data-unread', 'true');
    expect(link).toHaveClass('font-bold');
  });
  it('M7 개수를 모르는 안 읽음(DM)은 숫자 대신 점', async () => {
    const { SidebarItem } = await import('./SidebarItem.js');
    const { container } = render(
      <SidebarItem
        icon="@"
        label="박서연"
        href="/x"
        unread
        unreadDot
        mentionLabel=""
        unreadLabel="안 읽음"
      />,
    );
    expect(container.querySelector('.bg-badge')).toBeNull();
    expect(container.querySelector('.size-2.rounded-full')).not.toBeNull();
  });
});
