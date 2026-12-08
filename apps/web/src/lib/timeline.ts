import { LIMITS, type MessageDto } from '@weave/shared';
import type { PendingMessage } from '../stores/workspace';
import { dayKey } from './format';

// 메시지 목록에 그릴 행을 만든다 (MSG-08): 날짜 구분선, "새 메시지" 구분선, 같은 사람 연속 메시지 묶음,
// 연속된 참여 시스템 메시지 한 줄 묶음 (CH-04 "OOO님 외 3명이 참여했습니다")

export type Row =
  | { kind: 'day'; key: string; iso: string }
  | { kind: 'new'; key: 'new'; iso: string }
  | { kind: 'message'; key: string; message: MessageDto; grouped: boolean }
  | {
      kind: 'joined';
      key: string;
      /** 묶인 참여 메시지들 (seq 오름차순). key와 시간은 첫 메시지 */
      messages: MessageDto[];
      /** 참여한 사람 (중복 제거, 참여 순서) */
      userIds: string[];
    }
  | { kind: 'pending'; key: string; pending: PendingMessage; grouped: boolean };

/** 행이 속한 시각 (화면 위쪽에 띄우는 날짜 표시용) */
export function rowIso(r: Row): string {
  switch (r.kind) {
    case 'day':
    case 'new':
      return r.iso;
    case 'message':
      return r.message.createdAt;
    case 'joined':
      return r.messages[0]!.createdAt;
    case 'pending':
      return r.pending.createdAt;
  }
}

const joinedIds = (m: MessageDto): string[] => {
  const ids = (m.systemData as { userIds?: unknown } | null)?.userIds;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
};
const isJoin = (m: MessageDto) => m.kind === 'system' && m.systemType === 'member_joined';

export function buildTimeline(
  messages: MessageDto[],
  pending: PendingMessage[],
  opts: { timeZone: string; firstUnreadSeq: number | null; me: string },
): Row[] {
  const rows: Row[] = [];
  type Prev = { userId: string | null; at: number; day: string; system: boolean };
  let prev: Prev | null = null as Prev | null;
  let newInserted = false;
  const push = (userId: string | null, iso: string, system: boolean): { grouped: boolean } => {
    const at = new Date(iso).getTime();
    const day = dayKey(iso, opts.timeZone);
    if (!prev || prev.day !== day) rows.push({ kind: 'day', key: `day-${day}`, iso });
    const grouped =
      !!prev &&
      prev.day === day &&
      !system &&
      !prev.system &&
      prev.userId === userId &&
      at - prev.at < LIMITS.messageGroupingWindowMs;
    prev = { userId, at, day, system };
    return { grouped };
  };
  for (const m of messages) {
    if (
      !newInserted &&
      opts.firstUnreadSeq !== null &&
      m.seq >= opts.firstUnreadSeq &&
      m.userId !== opts.me &&
      m.kind === 'user'
    ) {
      rows.push({ kind: 'new', key: 'new', iso: m.createdAt });
      newInserted = true;
      if (prev) prev = { ...prev, userId: null }; // 구분선 다음 메시지는 묶지 않는다
    }
    const last = rows.at(-1);
    if (
      isJoin(m) &&
      last?.kind === 'joined' &&
      dayKey(last.messages[0]!.createdAt, opts.timeZone) === dayKey(m.createdAt, opts.timeZone)
    ) {
      // 바로 앞 행도 참여 메시지면 한 줄로 합친다 (사이에 다른 메시지·구분선이 있으면 합치지 않는다)
      const userIds = [...last.userIds];
      for (const id of joinedIds(m)) if (!userIds.includes(id)) userIds.push(id);
      rows[rows.length - 1] = { ...last, messages: [...last.messages, m], userIds };
      push(m.userId, m.createdAt, true);
      continue;
    }
    const { grouped } = push(m.userId, m.createdAt, m.kind === 'system');
    if (isJoin(m))
      rows.push({ kind: 'joined', key: m.id, messages: [m], userIds: [...new Set(joinedIds(m))] });
    else rows.push({ kind: 'message', key: m.id, message: m, grouped });
  }
  for (const p of pending) {
    const { grouped } = push(p.userId, p.createdAt, false);
    rows.push({ kind: 'pending', key: `p-${p.clientMsgId}`, pending: p, grouped });
  }
  return rows;
}
