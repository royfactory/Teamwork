import { useVirtualizer } from '@tanstack/react-virtual';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react';
import { dayLabel } from '../../lib/format';
import { handleRowNavigation } from './rowNavigation';
import { rowIso, type Row } from '../../lib/timeline';

// MSG-09 메시지 목록 가상 스크롤 (TanStack Virtual, 가변 높이)
// - 처음: 링크로 온 메시지(focus) > "새 메시지" 구분선(가운데) > 맨 아래
// - 위에 과거 메시지가 붙으면 보던 행(anchor)이 같은 자리에 오도록 scrollTop을 옮긴다
// - 아래에 있을 때(stick)만 새 메시지·높이 변화에 맞춰 맨 아래를 따라간다
// - 화면에 보이는 행만 DOM에 있으므로 날짜 구분선의 sticky 대신, 맨 위 행의 날짜를 위에 띄운다

const NEAR_TOP = 200;
const NEAR_BOTTOM = 80;

export type ListItem = { kind: 'top'; key: 'top' } | Row;

function estimate(item: ListItem | undefined): number {
  switch (item?.kind) {
    case 'top':
      return 120;
    case 'day':
      return 44;
    case 'new':
      return 28;
    case 'joined':
      return 30;
    case 'message':
      return item.message.kind === 'system' ? 30 : item.grouped ? 28 : 64;
    case 'pending':
      return item.grouped ? 28 : 64;
    default:
      return 40;
  }
}

export interface MessageListHandle {
  scrollToBottom(): void;
}

export interface MessageListProps {
  label: string;
  items: ListItem[];
  timeZone: string;
  /** 위에 더 불러올 과거가 있는지 (빈 화면 채우기) */
  hasMoreBefore: boolean;
  /** 아래로 더 불러올 메시지가 있으면 맨 아래 따라가기를 하지 않는다 */
  hasMoreAfter: boolean;
  /** 이 메시지가 목록에 들어오면 가운데로 스크롤한다 (MSG-09 링크) */
  focusId: string | null;
  onFocused: (id: string) => void;
  onAtBottomChange: (atBottom: boolean) => void;
  onNearTop: () => void;
  onNearBottom: () => void;
  /**
   * NOTI-01 화면(뷰포트)에 실제로 보이는 메시지 중 가장 큰 seq. 처음 위치가 확정된 뒤부터,
   * 스크롤하거나 행이 바뀔 때마다 알린다(값이 바뀔 때만). 보이는 메시지가 없으면 부르지 않는다
   */
  onVisibleSeq?: (seq: number) => void;
  renderItem: (item: ListItem) => ReactNode;
  /** 스크린리더용: 새로 온 메시지 알림 (가상 스크롤로 생기는 DOM 추가를 읽지 않도록 분리) */
  announcement: string;
}

const isAnchorable = (it: ListItem | undefined) =>
  it?.kind === 'message' || it?.kind === 'joined' || it?.kind === 'pending';

const itemHasId = (it: ListItem, id: string) =>
  it.kind === 'message'
    ? it.message.id === id
    : it.kind === 'joined'
      ? it.messages.some((m) => m.id === id)
      : false;

export const MessageList = forwardRef<MessageListHandle, MessageListProps>(function MessageList(
  {
    label,
    items,
    timeZone,
    hasMoreBefore,
    hasMoreAfter,
    focusId,
    onFocused,
    onAtBottomChange,
    onNearTop,
    onNearBottom,
    onVisibleSeq,
    renderItem,
    announcement,
  },
  ref,
) {
  const scroller = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => estimate(items[i]),
    getItemKey: (i) => items[i]?.key ?? i,
    overscan: 10,
  });
  const stick = useRef(true);
  const initialized = useRef(false);
  /**
   * 처음 위치(새 메시지 구분선·링크 메시지·맨 아래)를 잡을 때까지 false.
   * 그동안은 스크롤 이벤트로 과거·최신을 불러오거나 맨 아래 따라가기를 하지 않는다.
   * (행 높이를 재기 전 추정 위치로 스크롤하면 엉뚱한 곳에 멈추고, 맨 위라서 과거부터 불러오게 된다)
   */
  const positioned = useRef(false);
  const settling = useRef<number | null>(null);
  const anchor = useRef<{ key: string; offset: number } | null>(null);
  const atBottomRef = useRef<boolean | null>(null);
  const hasMoreAfterRef = useRef(hasMoreAfter);
  hasMoreAfterRef.current = hasMoreAfter;
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const pinBottom = useCallback(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  /** 지금 화면 맨 위에 걸친 행과 그 안에서의 위치 (과거 메시지가 붙어도 같은 자리를 보이게) */
  const recordAnchor = () => {
    const el = scroller.current;
    if (!el) return;
    const top = el.scrollTop;
    // 기준은 메시지 행만: 맨 위 안내·로딩 행('top')은 과거가 붙어도 0번 자리에 남고, 날짜 구분선은 같은 날
    // 메시지가 위에 붙으면 그 앞으로 옮겨 간다. 이런 행을 기준으로 삼으면 scrollTop이 0에 머물고,
    // 0에서는 스크롤 이벤트가 없어 과거를 더 불러오지 못한다
    const list = itemsRef.current;
    const first = virtualizer
      .getVirtualItems()
      .find((v) => v.end > top && isAnchorable(list[v.index]));
    anchor.current = first ? { key: String(first.key), offset: top - first.start } : null;
  };

  const lastVisible = useRef(0);
  /** 뷰포트에 걸친 메시지 행의 가장 큰 seq (가상 목록의 위치 계산으로 판단한다) */
  const reportVisible = () => {
    const el = scroller.current;
    if (!el || !onVisibleSeq || !positioned.current) return;
    const top = el.scrollTop;
    const bottom = top + el.clientHeight;
    const list = itemsRef.current;
    let max = 0;
    for (const v of virtualizer.getVirtualItems()) {
      if (v.end <= top || v.start >= bottom) continue;
      const it = list[v.index];
      if (it?.kind === 'message') max = Math.max(max, it.message.seq);
      else if (it?.kind === 'joined') max = Math.max(max, it.messages.at(-1)!.seq);
    }
    if (max > 0 && max !== lastVisible.current) {
      lastVisible.current = max;
      onVisibleSeq(max);
    }
  };

  const report = () => {
    reportVisible();
    const el = scroller.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
    stick.current = bottom && !hasMoreAfterRef.current;
    if (bottom !== atBottomRef.current) {
      atBottomRef.current = bottom;
      onAtBottomChange(bottom);
    }
    if (el.scrollTop < NEAR_TOP) onNearTop();
    if (bottom) onNearBottom();
  };

  const onScroll = () => {
    if (!positioned.current) return;
    recordAnchor();
    report();
  };

  /**
   * 목표 위치를 잡는다: 행 높이를 재는 동안 위치가 바뀌므로, 매 프레임 측정값으로 목표 offset을 다시 계산해
   * scrollTop에 넣고, 3프레임 연속 그대로면 끝낸다(최대 90프레임)
   */
  const settle = useCallback(
    (target: () => number | null, done: () => void) => {
      if (settling.current !== null) cancelAnimationFrame(settling.current);
      positioned.current = false;
      let frames = 0;
      let stable = 0;
      let last = Number.NaN;
      const tick = () => {
        const el = scroller.current;
        if (!el) return;
        const want = target();
        if (want !== null) el.scrollTop = want;
        const now = el.scrollTop;
        stable = Math.abs(now - last) < 1 ? stable + 1 : 0;
        last = now;
        if (stable >= 3 || ++frames >= 90) {
          settling.current = null;
          positioned.current = true;
          done();
          recordAnchor();
          report();
          return;
        }
        settling.current = requestAnimationFrame(tick);
      };
      tick();
    },
    // recordAnchor·report는 ref만 읽는다
    [virtualizer],
  );
  useEffect(
    () => () => {
      // 위치를 잡는 중에 effect가 정리되면(StrictMode의 effect 재실행 포함) 다음 실행에서 처음부터 다시 잡는다.
      // 그대로 두면 initialized가 true라 다시 시작하지 않고 scrollTop 0에 남는다
      if (settling.current !== null) {
        cancelAnimationFrame(settling.current);
        settling.current = null;
        if (!positioned.current) initialized.current = false;
      }
    },
    [],
  );

  const centerOf = useCallback(
    (key: string) => () => {
      const idx = itemsRef.current.findIndex((it) => it.key === key);
      if (idx < 0) return null;
      const off = virtualizer.getOffsetForIndex(idx, 'center');
      return off ? off[0] : null;
    },
    [virtualizer],
  );
  const bottomOf = useCallback(() => scroller.current?.scrollHeight ?? null, []);

  useImperativeHandle(
    ref,
    () => ({
      scrollToBottom: () => {
        stick.current = true;
        settle(bottomOf, () => (stick.current = !hasMoreAfterRef.current));
      },
    }),
    [settle, bottomOf],
  );

  // 처음 위치: 링크로 온 메시지는 focus 효과가 맡는다. 그 밖에는 "새 메시지" 구분선(가운데) 또는 맨 아래
  useLayoutEffect(() => {
    if (initialized.current) return;
    if (items.length <= 1) {
      positioned.current = true; // 빈 대화방: 새 메시지가 오면 맨 아래를 따라간다
      return;
    }
    initialized.current = true;
    if (focusId) return;
    const divider = items.find((it) => it.kind === 'new');
    if (divider) {
      stick.current = false;
      settle(centerOf(divider.key), () => (stick.current = false));
    } else {
      stick.current = false;
      settle(bottomOf, () => (stick.current = !hasMoreAfterRef.current));
    }
  }, [items, focusId, settle, centerOf, bottomOf]);

  // 행이 바뀌었을 때: 아래를 보고 있으면 따라가고, 아니면 보던 행을 같은 자리에 둔다(과거 메시지를 위에 붙인 경우)
  // 과거가 위에 붙었는지는 첫 메시지 행으로 판단한다(맨 앞 날짜 구분선은 같은 날이면 키가 그대로다)
  const firstKey = items.find(isAnchorable)?.key;
  const prevFirstKey = useRef(firstKey);
  const totalSize = virtualizer.getTotalSize();
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !initialized.current || !positioned.current) {
      prevFirstKey.current = firstKey;
      return;
    }
    if (stick.current) {
      pinBottom();
    } else if (prevFirstKey.current !== firstKey && anchor.current) {
      const idx = items.findIndex((it) => it.key === anchor.current!.key);
      const start = idx >= 0 ? virtualizer.measurementsCache[idx]?.start : undefined;
      if (start !== undefined) el.scrollTop = start + anchor.current.offset;
    }
    prevFirstKey.current = firstKey;
    // 스크롤 없이 새 행이 화면 안에 들어온 경우(짧은 목록 등)
    reportVisible();
  }, [items, firstKey, totalSize, virtualizer, pinBottom]);

  // 화면이 다 차지 않으면 스크롤 이벤트가 없으니 과거를 더 불러온다
  useEffect(() => {
    const el = scroller.current;
    if (!positioned.current) return;
    if (el && hasMoreBefore && el.scrollHeight <= el.clientHeight + NEAR_TOP) onNearTop();
  }, [items.length, hasMoreBefore, onNearTop]);

  // MSG-09 링크로 온 메시지: 목록에 들어오면 가운데로
  useLayoutEffect(() => {
    if (!focusId) return;
    const it = items.find((x) => itemHasId(x, focusId));
    if (!it) return;
    stick.current = false;
    initialized.current = true;
    onFocused(focusId);
    settle(centerOf(it.key), () => (stick.current = false));
  }, [focusId, items, settle, centerOf, onFocused]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (scroller.current) handleRowNavigation(e, scroller.current);
  };

  // 가상 목록은 스크롤 뒤 다음 렌더에서 범위를 갱신하므로, 렌더마다 보이는 범위를 다시 확인한다(행 30개 남짓)
  useLayoutEffect(() => {
    reportVisible();
  });

  const virtualItems = virtualizer.getVirtualItems();
  const offset = virtualizer.scrollOffset ?? 0;
  const topItem = virtualItems.find((v) => v.end > offset + 8);
  const top = topItem ? items[topItem.index] : undefined;
  const floatingDay =
    offset > 40 && top && top.kind !== 'top' ? dayLabel(rowIso(top), timeZone) : null;

  return (
    <>
      {/* 목록(role=log) 밖에 둔다: 목록 안 글자 검색과 겹치지 않게 */}
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
      <div
        ref={scroller}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        // 키보드로 목록을 스크롤하고 ↑/↓로 행에 들어간다
        tabIndex={0}
        className="relative min-h-0 flex-1 overflow-y-auto pb-2 [overflow-anchor:none] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
        role="log"
        aria-label={label}
        // 가상 스크롤은 스크롤할 때마다 행을 DOM에 넣고 빼므로 목록 자체는 읽지 않는다. 새 메시지는 아래 알림 영역이 읽는다
        aria-live="off"
        data-testid="message-list"
      >
        {floatingDay && (
          <div aria-hidden className="pointer-events-none sticky top-0 z-20 h-0">
            <div className="flex justify-center pt-2">
              <span className="rounded-full border border-line bg-canvas px-3 py-0.5 text-xs font-semibold text-fg-muted shadow-sm">
                {floatingDay}
              </span>
            </div>
          </div>
        )}
        <div style={{ height: totalSize, position: 'relative', width: '100%' }}>
          {virtualItems.map((v) => (
            <div
              key={v.key}
              data-index={v.index}
              ref={virtualizer.measureElement}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${v.start}px)`,
              }}
            >
              {renderItem(items[v.index]!)}
            </div>
          ))}
        </div>
      </div>
    </>
  );
});
