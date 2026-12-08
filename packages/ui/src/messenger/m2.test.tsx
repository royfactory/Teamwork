import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Avatar } from '../primitives/Avatar.js';
import { PresenceDot } from '../primitives/PresenceDot.js';
import { ActivityItem } from './ActivityItem.js';
import { Autocomplete } from './Autocomplete.js';
import { EmojiPicker, moveIndex } from './EmojiPicker.js';
import { MessageItem } from './MessageItem.js';
import { ReactionChip } from './ReactionChip.js';
import { SidebarItem } from './SidebarItem.js';
import { ThreadSummary } from './ThreadSummary.js';

describe('PRES-01 PresenceDot', () => {
  it('PRES-01 online은 채운 원, away는 테두리 원, offline은 그리지 않는다 (모양으로도 구분)', () => {
    const { container, rerender } = render(<PresenceDot presence="online" label="접속 중" />);
    expect(screen.getByRole('img', { name: '접속 중' })).toHaveClass('bg-online');
    rerender(<PresenceDot presence="away" label="자리 비움" />);
    expect(screen.getByRole('img', { name: '자리 비움' })).toHaveClass('border-2');
    rerender(<PresenceDot presence="offline" />);
    expect(container).toBeEmptyDOMElement();
  });
  it('아바타 우하단에 점을 붙인다', () => {
    const { container } = render(<Avatar userId="u" name="김지은" presence="online" />);
    expect(container.querySelector('[data-presence="online"]')).not.toBeNull();
  });
});

describe('MSG-07 ReactionChip', () => {
  it('MSG-07 내가 누른 리액션은 aria-pressed + 강조, 누르면 토글', () => {
    const fn = vi.fn();
    render(
      <ReactionChip emoji="👍" count={3} mine label=":thumbsup: 3명" tooltip="a" onToggle={fn} />,
    );
    const b = screen.getByRole('button', { name: ':thumbsup: 3명' });
    expect(b).toHaveAttribute('aria-pressed', 'true');
    expect(b).toHaveClass('border-line-selected');
    fireEvent.click(b);
    expect(fn).toHaveBeenCalledOnce();
  });
});

describe('THR-02 ThreadSummary', () => {
  it('THR-02 참여자 최대 5명, 답글 수, 누르면 스레드를 연다', () => {
    const fn = vi.fn();
    const ps = Array.from({ length: 7 }, (_, i) => ({ userId: `u${i}`, name: `사람${i}` }));
    const { container } = render(
      <ThreadSummary
        participants={ps}
        replyLabel="답글 7개"
        lastReplyLabel="5분 전"
        viewLabel="스레드 보기"
        onOpen={fn}
      />,
    );
    expect(container.querySelectorAll('[aria-hidden] > span').length).toBeLessThanOrEqual(5);
    fireEvent.click(screen.getByRole('button', { name: /답글 7개/ }));
    expect(fn).toHaveBeenCalledOnce();
  });
});

describe('MSG-03 Autocomplete', () => {
  it('MSG-03 최대 8개, 선택 항목은 aria-selected, 누르면 onPick', () => {
    const fn = vi.fn();
    const items = Array.from({ length: 12 }, (_, i) => ({ id: `${i}`, label: `사람${i}` }));
    render(
      <Autocomplete
        id="ac"
        label="사람 제안"
        items={items}
        activeIndex={1}
        onPick={fn}
        anchor={{ left: 0, top: 0, bottom: 10 }}
        countLabel="제안 12개"
      />,
    );
    const opts = screen.getAllByRole('option');
    expect(opts).toHaveLength(8);
    expect(opts[1]).toHaveAttribute('aria-selected', 'true');
    expect(opts[1]).toHaveAttribute('id', 'ac-1');
    expect(opts[1]!.className).toContain('before:bg-mention-bar'); // 색만이 아니라 막대
    expect(screen.getByText('제안 12개')).toHaveAttribute('aria-live', 'polite');
    fireEvent.click(opts[2]!);
    expect(fn).toHaveBeenCalledWith(2);
  });
  it('위치가 없으면 그리지 않는다', () => {
    const { container } = render(
      <Autocomplete
        id="ac"
        label="x"
        items={[{ id: '1', label: 'a' }]}
        activeIndex={0}
        onPick={() => {}}
        anchor={null}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('MSG-04 EmojiPicker', () => {
  const emojis = [
    { name: 'smile', char: '😄', label: '웃음', group: 0, keywords: 'smile 웃음' },
    { name: 'thumbsup', char: '👍', label: '엄지', group: 1, keywords: '+1 thumbsup 좋아요' },
    { name: 'tada', char: '🎉', label: '축하', group: 1, keywords: 'tada 축하' },
  ];
  const labels = { search: '이모지 검색', recent: '최근', empty: '없음' };
  it('MSG-04 검색으로 거르고 Enter로 첫 결과를 고른다', () => {
    const fn = vi.fn();
    render(
      <EmojiPicker
        emojis={emojis}
        groups={[
          { id: 0, label: '얼굴' },
          { id: 1, label: '사람' },
        ]}
        labels={labels}
        onPick={fn}
      />,
    );
    const input = screen.getByRole('searchbox', { name: '이모지 검색' });
    fireEvent.change(input, { target: { value: '좋아' } });
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(fn).toHaveBeenCalledWith('thumbsup');
  });
  it('↓로 격자에 들어가 방향키로 옮긴다', () => {
    render(
      <EmojiPicker
        emojis={emojis}
        groups={[
          { id: 0, label: '얼굴' },
          { id: 1, label: '사람' },
        ]}
        recent={['tada']}
        labels={labels}
        onPick={() => {}}
      />,
    );
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'ArrowDown' });
    const first = document.activeElement as HTMLElement;
    expect(first).toHaveAccessibleName('축하'); // 최근이 먼저, 이름은 한국어
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(document.activeElement).toHaveAccessibleName('웃음');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(first); // 위 섹션의 같은 열
    fireEvent.keyDown(first, { key: 'ArrowUp' });
    expect(screen.getByRole('searchbox')).toHaveFocus(); // 첫 줄에서 ↑ → 검색창
    expect(screen.queryByRole('dialog')).toBeNull(); // 대화상자 역할은 팝오버가 맡는다
  });
  it('섹션 경계를 넘을 때 같은 열을 지키고, 짧은 마지막 줄은 끝으로', () => {
    // 섹션 크기 10(두 줄: 8 + 2), 5
    expect(moveIndex([10, 5], 3, 'ArrowDown')).toBe(9); // 아래 줄이 짧아 그 줄 끝(9)
    expect(moveIndex([10, 5], 9, 'ArrowDown')).toBe(11); // 열 1 → 다음 섹션 열 1
    expect(moveIndex([10, 5], 14, 'ArrowUp')).toBe(9); // 열 4 → 위 섹션 마지막 줄(2개)의 끝
    expect(moveIndex([10, 5], 2, 'ArrowUp')).toBe(-1);
  });
});

describe('MSG-03 / PRES-03 MessageItem · SidebarItem', () => {
  it('MSG-03 나를 멘션한 메시지는 data-mentioned와 bg.mention', () => {
    const { container } = render(
      <MessageItem
        userId="u"
        authorName="김지은"
        grouped={false}
        time="t"
        timeTitle="t"
        mentioned
        statusEmoji="🌴"
      >
        본문
      </MessageItem>,
    );
    const row = container.querySelector('[data-mentioned="true"]');
    expect(row).toHaveClass('bg-mention');
    expect(screen.getByText('🌴')).toBeInTheDocument();
  });
  it('MSG-10 임시 저장이 있는 대화방은 연필 아이콘 + 문구', () => {
    render(<SidebarItem icon="#" label="dev" href="/x" mentionLabel="" draftLabel="임시 저장됨" />);
    expect(screen.getByRole('link', { name: '#dev' })).toHaveAccessibleDescription('임시 저장됨');
  });
});

describe('NOTI-02 ActivityItem', () => {
  it('NOTI-02 안 읽은 항목은 굵게 + 점 + 문구, 누르면 연다', () => {
    const fn = vi.fn();
    render(
      <ActivityItem
        icon="@"
        title="김지은님이 멘션"
        preview="안녕"
        meta="#dev"
        unread
        unreadLabel="안 읽음"
        onOpen={fn}
      />,
    );
    const b = screen.getByRole('button', { name: /김지은님이 멘션.*안 읽음/ });
    expect(b).toHaveAttribute('data-unread', 'true');
    fireEvent.click(b);
    expect(fn).toHaveBeenCalledOnce();
  });
});
