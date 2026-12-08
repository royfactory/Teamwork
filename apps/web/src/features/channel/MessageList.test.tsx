import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MessageDto } from '@weave/shared';
import { StrictMode } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildTimeline } from '../../lib/timeline';
import { MessageList, type ListItem } from './MessageList';

// jsdom에는 레이아웃이 없으니 스크롤 영역 600px(clientHeight), 행 40px(offsetHeight)로 흉내 낸다.
// scrollTop도 브라우저처럼 [0, scrollHeight - clientHeight]로 제한하고 scroll 이벤트를 보낸다
const tops = new WeakMap<Element, number>();
const contentHeight = (el: Element) =>
  Math.max(0, ...[...el.children].map((c) => parseFloat((c as HTMLElement).style.height) || 0));
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return Math.max(contentHeight(this), 600);
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) {
      return tops.get(this) ?? 0;
    },
    set(this: HTMLElement, v: number) {
      const next = Math.max(0, Math.min(v, this.scrollHeight - 600));
      if (next === (tops.get(this) ?? 0)) return;
      tops.set(this, next);
      this.dispatchEvent(new Event('scroll'));
    },
  });
  HTMLElement.prototype.scrollTo = function (this: HTMLElement, o?: ScrollToOptions | number) {
    if (typeof o === 'object' && o.top !== undefined) this.scrollTop = o.top;
  } as typeof HTMLElement.prototype.scrollTo;
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  // 행 높이 측정(offsetHeight)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40);
});
afterAll(() => vi.restoreAllMocks());

const many = (n: number): MessageDto[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `m${i + 1}`,
    channelId: 'c',
    seq: i + 1,
    userId: i % 2 ? 'a' : 'b',
    kind: 'user',
    systemType: null,
    systemData: null,
    clientMsgId: null,
    contentJson: null,
    contentText: `메시지 ${i + 1}`,
    threadRootId: null,
    replyCount: 0,
    editedAt: null,
    deletedAt: null,
    // 10분 간격 → 묶이지 않는다
    createdAt: new Date(Date.UTC(2026, 0, 1) + i * 600_000).toISOString(),
  }));

const setup = (n: number, focusId: string | null = null, onFocused = vi.fn()) => {
  const rows = buildTimeline(many(n), [], {
    timeZone: 'Asia/Seoul',
    firstUnreadSeq: null,
    me: 'a',
  });
  const items: ListItem[] = [{ kind: 'top', key: 'top' }, ...rows];
  render(
    <MessageList
      label="#general"
      items={items}
      timeZone="Asia/Seoul"
      hasMoreBefore={false}
      hasMoreAfter={false}
      focusId={focusId}
      onFocused={onFocused}
      onAtBottomChange={() => {}}
      onNearTop={() => {}}
      onNearBottom={() => {}}
      announcement=""
      renderItem={(it) =>
        it.kind === 'message' ? <p data-row>{it.message.contentText}</p> : <div data-row />
      }
    />,
  );
  return { items, onFocused };
};

describe('MSG-09 가상 스크롤', () => {
  it('MSG-09 메시지가 1만 개여도 화면 근처의 행만 DOM에 그린다', async () => {
    setup(10_000);
    const log = screen.getByRole('log', { name: '#general' });
    await waitFor(() => expect(log.querySelectorAll('[data-row]').length).toBeGreaterThan(0));
    expect(log.querySelectorAll('[data-row]').length).toBeLessThan(100);
  });

  it('MSG-09 링크로 온 메시지가 목록에 있으면 그 위치로 스크롤하고 onFocused를 부른다', async () => {
    const { onFocused } = setup(2_000, 'm1000');
    await waitFor(() => expect(onFocused).toHaveBeenCalledWith('m1000'));
  });

  it('목록 자체는 aria-live를 끄고, 새 메시지 알림은 별도 영역이 읽는다', () => {
    setup(10);
    expect(screen.getByRole('log')).toHaveAttribute('aria-live', 'off');
  });

  it('MSG-09 위에 과거 메시지 50개가 붙어도 보던 메시지가 화면의 같은 자리에 있다', async () => {
    const all = many(300);
    const props = (msgs: MessageDto[]) => {
      const rows = buildTimeline(msgs, [], {
        timeZone: 'Asia/Seoul',
        firstUnreadSeq: null,
        me: 'a',
      });
      return {
        label: '#general',
        items: [{ kind: 'top', key: 'top' }, ...rows] as ListItem[],
        timeZone: 'Asia/Seoul',
        hasMoreBefore: true,
        hasMoreAfter: false,
        focusId: null,
        onFocused: () => {},
        onAtBottomChange: () => {},
        onNearTop: () => {},
        onNearBottom: () => {},
        announcement: '',
        renderItem: (it: ListItem) =>
          it.kind === 'message' ? <p data-id={it.message.id}>{it.message.contentText}</p> : <div />,
      };
    };
    const { rerender } = render(<MessageList {...props(all.slice(100))} />);
    const log = screen.getByRole('log');
    await waitFor(() => expect(log.querySelectorAll('[data-id]').length).toBeGreaterThan(0));
    // 중간쯤으로 스크롤
    act(() => {
      log.scrollTop = 2_000;
    });
    const onScreen = () => {
      const el = [...log.querySelectorAll<HTMLElement>('[data-id]')].find((e) => {
        const y = parseFloat(e.parentElement!.style.transform.replace(/[^\d.]/g, ''));
        return y >= log.scrollTop;
      })!;
      const y = parseFloat(el.parentElement!.style.transform.replace(/[^\d.]/g, ''));
      return { id: el.dataset.id, offset: y - log.scrollTop };
    };
    await waitFor(() => expect(onScreen().id).toBeDefined());
    const before = onScreen();
    rerender(<MessageList {...props(all.slice(50))} />); // 과거 50개 추가
    await waitFor(() => {
      const el = log.querySelector<HTMLElement>(`[data-id="${before.id}"]`)!;
      const y = parseFloat(el.parentElement!.style.transform.replace(/[^\d.]/g, ''));
      expect(y - log.scrollTop).toBeCloseTo(before.offset, 0);
    });
    expect(log.scrollTop).toBeGreaterThan(2_000);
  });

  it('MSG-09 맨 위(scrollTop 0)에서 과거가 붙어도 보던 첫 메시지가 같은 자리에 남는다 (계속 위로 불러오기)', async () => {
    const all = many(200);
    const props = (msgs: MessageDto[]) => ({
      label: '#general',
      items: [
        { kind: 'top', key: 'top' },
        ...buildTimeline(msgs, [], { timeZone: 'Asia/Seoul', firstUnreadSeq: null, me: 'a' }),
      ] as ListItem[],
      timeZone: 'Asia/Seoul',
      hasMoreBefore: true,
      hasMoreAfter: false,
      focusId: null,
      onFocused: () => {},
      onAtBottomChange: () => {},
      onNearTop: () => {},
      onNearBottom: () => {},
      announcement: '',
      renderItem: (it: ListItem) =>
        it.kind === 'message' ? <p data-id={it.message.id}>{it.message.contentText}</p> : <div />,
    });
    const { rerender } = render(<MessageList {...props(all.slice(150))} />);
    const log = screen.getByRole('log');
    await waitFor(() => expect(log.querySelectorAll('[data-id]').length).toBeGreaterThan(0));
    act(() => {
      log.scrollTop = 0;
    });
    rerender(<MessageList {...props(all.slice(100))} />); // 50개가 위에 붙는다
    await waitFor(() => expect(log.scrollTop).toBeGreaterThan(1_000));
  });

  it('MSG-09 StrictMode(개발 모드의 effect 재실행)에서도 처음 위치(맨 아래, 새 메시지 구분선)를 잡는다', async () => {
    const msgs = many(300);
    const rows = buildTimeline(msgs, [], { timeZone: 'Asia/Seoul', firstUnreadSeq: 101, me: 'z' });
    const items: ListItem[] = [{ kind: 'top', key: 'top' }, ...rows];
    const onAt = vi.fn();
    render(
      <StrictMode>
        <MessageList
          label="#general"
          items={items}
          timeZone="Asia/Seoul"
          hasMoreBefore={false}
          hasMoreAfter={false}
          focusId={null}
          onFocused={() => {}}
          onAtBottomChange={onAt}
          onNearTop={() => {}}
          onNearBottom={() => {}}
          announcement=""
          renderItem={(it) =>
            it.kind === 'new' ? <div role="separator" aria-label="새 메시지" /> : <div />
          }
        />
      </StrictMode>,
    );
    const log = screen.getByRole('log');
    // 구분선(seq 101 앞)이 화면 가운데 근처로 온다: 맨 위(0)도 맨 아래도 아니다
    await waitFor(() => expect(onAt).toHaveBeenCalledWith(false));
    expect(log.scrollTop).toBeGreaterThan(2_000);
    expect(log.scrollTop).toBeLessThan(log.scrollHeight - 600 - 100);
    expect(screen.getByRole('separator', { name: '새 메시지' })).toBeInTheDocument();
  });

  it('UX-06 목록에서 ↑/↓로 메시지 행에 포커스를 옮긴다 (행 포커스 시 툴바가 보이는 06 §8)', async () => {
    const rows = buildTimeline(many(5), [], {
      timeZone: 'Asia/Seoul',
      firstUnreadSeq: null,
      me: 'z',
    });
    render(
      <MessageList
        label="#general"
        items={[{ kind: 'top', key: 'top' }, ...rows]}
        timeZone="Asia/Seoul"
        hasMoreBefore={false}
        hasMoreAfter={false}
        focusId={null}
        onFocused={() => {}}
        onAtBottomChange={() => {}}
        onNearTop={() => {}}
        onNearBottom={() => {}}
        announcement=""
        renderItem={(it) =>
          it.kind === 'message' ? (
            <div data-message-row="" tabIndex={-1}>
              {it.message.contentText}
            </div>
          ) : (
            <div />
          )
        }
      />,
    );
    const log = screen.getByRole('log');
    await waitFor(() => expect(screen.getByText('메시지 5')).toBeInTheDocument());
    act(() => log.focus());
    fireEvent.keyDown(log, { key: 'ArrowUp' });
    const focused = document.activeElement as HTMLElement;
    expect(focused).toHaveAttribute('data-message-row');
    fireEvent.keyDown(focused, { key: 'ArrowUp' });
    const prev = document.activeElement as HTMLElement;
    expect(prev).not.toBe(focused);
    expect(prev).toHaveAttribute('data-message-row');
    fireEvent.keyDown(prev, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(focused);
  });

  it('NOTI-01 위치가 정해진 뒤 화면에 보이는 메시지까지만 알리고, 스크롤하면 더 큰 seq를 알린다', async () => {
    const msgs = many(300);
    const rows = buildTimeline(msgs, [], { timeZone: 'Asia/Seoul', firstUnreadSeq: 101, me: 'z' });
    const onVisible = vi.fn();
    render(
      <MessageList
        label="#general"
        items={[{ kind: 'top', key: 'top' }, ...rows]}
        timeZone="Asia/Seoul"
        hasMoreBefore={false}
        hasMoreAfter={false}
        focusId={null}
        onFocused={() => {}}
        onAtBottomChange={() => {}}
        onNearTop={() => {}}
        onNearBottom={() => {}}
        onVisibleSeq={onVisible}
        announcement=""
        renderItem={() => <div />}
      />,
    );
    const log = screen.getByRole('log');
    await waitFor(() => expect(onVisible).toHaveBeenCalled());
    const first = onVisible.mock.calls.at(-1)![0] as number;
    // 구분선(101) 근처가 보인다: 맨 아래(300)까지 읽지 않는다
    expect(first).toBeGreaterThanOrEqual(101);
    expect(first).toBeLessThan(200);
    act(() => {
      log.scrollTop = log.scrollHeight;
    });
    await waitFor(() => expect(onVisible.mock.calls.at(-1)![0]).toBe(300));
  });
});
