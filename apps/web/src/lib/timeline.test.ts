import type { MessageDto } from '@weave/shared';
import { describe, expect, it } from 'vitest';
import { dayLabel, timeLabel } from './format';
import { buildTimeline } from './timeline';

const TZ = 'Asia/Seoul';
let seq = 0;
const msg = (
  userId: string | null,
  iso: string,
  kind: 'user' | 'system' = 'user',
  system?: { type: string; userIds?: string[] },
): MessageDto => ({
  id: `m${++seq}`,
  channelId: 'c',
  seq,
  userId,
  kind,
  systemType: kind === 'system' ? (system?.type ?? 'member_joined') : null,
  systemData: system?.userIds ? { userIds: system.userIds } : null,
  clientMsgId: null,
  contentJson: null,
  contentText: 'x',
  threadRootId: null,
  replyCount: 0,
  editedAt: null,
  deletedAt: null,
  createdAt: iso,
});
const kinds = (rows: ReturnType<typeof buildTimeline>) =>
  rows.map((r) =>
    r.kind === 'message'
      ? `${r.message.userId}${r.grouped ? '+' : ''}`
      : r.kind === 'joined'
        ? `joined(${r.userIds.join(',')})`
        : r.kind,
  );
const join = (iso: string, ...userIds: string[]) =>
  msg(null, iso, 'system', { type: 'member_joined', userIds });

describe('MSG-08 메시지 목록 표시', () => {
  it('MSG-08 같은 사람이 5분 안에 이어 보낸 메시지는 묶는다', () => {
    const rows = buildTimeline(
      [
        msg('a', '2026-12-08T01:00:00Z'),
        msg('a', '2026-12-08T01:04:59Z'),
        msg('a', '2026-12-08T01:10:00Z'),
        msg('b', '2026-12-08T01:10:30Z'),
      ],
      [],
      { timeZone: TZ, firstUnreadSeq: null, me: 'a' },
    );
    expect(kinds(rows)).toEqual(['day', 'a', 'a+', 'a', 'b']);
  });

  it('MSG-08 날짜가 바뀌면(사용자 시간대 기준) 날짜 구분선을 넣고 묶지 않는다', () => {
    // 14:59 UTC = 23:59 KST, 15:01 UTC = 다음날 00:01 KST
    const rows = buildTimeline(
      [msg('a', '2026-12-07T14:59:00Z'), msg('a', '2026-12-07T15:01:00Z')],
      [],
      { timeZone: TZ, firstUnreadSeq: null, me: 'a' },
    );
    expect(kinds(rows)).toEqual(['day', 'a', 'day', 'a']);
  });

  it('MSG-08 시스템 메시지와는 묶지 않는다', () => {
    const rows = buildTimeline(
      [
        msg('a', '2026-12-08T01:00:00Z'),
        msg(null, '2026-12-08T01:01:00Z', 'system'),
        msg('a', '2026-12-08T01:02:00Z'),
      ],
      [],
      { timeZone: TZ, firstUnreadSeq: null, me: 'a' },
    );
    expect(kinds(rows)).toEqual(['day', 'a', 'joined()', 'a']);
  });

  it('MSG-08 마지막 읽음 위치 다음, 다른 사람의 첫 메시지 앞에 "새 메시지" 구분선을 넣는다', () => {
    const ms = [
      msg('a', '2026-12-08T01:00:00Z'),
      msg('a', '2026-12-08T01:01:00Z'),
      msg('b', '2026-12-08T01:02:00Z'),
      msg('b', '2026-12-08T01:02:30Z'),
    ];
    const rows = buildTimeline(ms, [], { timeZone: TZ, firstUnreadSeq: ms[1]!.seq, me: 'a' });
    expect(kinds(rows)).toEqual(['day', 'a', 'a+', 'new', 'b', 'b+']);
  });

  it('전송 중인 메시지는 목록 끝에 붙고 앞 메시지와 묶일 수 있다', () => {
    const rows = buildTimeline(
      [msg('a', '2026-12-08T01:00:00Z')],
      [
        {
          clientMsgId: 'p1',
          channelId: 'c',
          userId: 'a',
          contentJson: null,
          contentText: 'y',
          createdAt: '2026-12-08T01:00:30Z',
          status: 'pending',
        },
      ],
      { timeZone: TZ, firstUnreadSeq: null, me: 'a' },
    );
    expect(rows.at(-1)).toMatchObject({ kind: 'pending', grouped: true });
  });
});

describe('CH-04 참여 시스템 메시지 묶기', () => {
  it('CH-04 연속된 참여 메시지는 한 줄로 묶고, 같은 사람은 한 번만 센다', () => {
    const rows = buildTimeline(
      [
        join('2026-12-08T01:00:00Z', 'u1'),
        join('2026-12-08T01:05:00Z', 'u2', 'u3'),
        join('2026-12-08T02:00:00Z', 'u1', 'u4'),
      ],
      [],
      { timeZone: TZ, firstUnreadSeq: null, me: 'a' },
    );
    expect(kinds(rows)).toEqual(['day', 'joined(u1,u2,u3,u4)']);
    const group = rows[1] as Extract<(typeof rows)[number], { kind: 'joined' }>;
    expect(group.messages).toHaveLength(3);
    expect(group.key).toBe(group.messages[0]!.id); // 새 참여가 붙어도 키가 바뀌지 않는다(스크롤 위치 유지)
  });

  it('CH-04 사이에 일반 메시지·다른 시스템 메시지·날짜가 끼면 따로 둔다', () => {
    const rows = buildTimeline(
      [
        join('2026-12-08T01:00:00Z', 'u1'),
        msg('a', '2026-12-08T01:01:00Z'),
        join('2026-12-08T01:02:00Z', 'u2'),
        msg(null, '2026-12-08T01:03:00Z', 'system', { type: 'member_left', userIds: ['u9'] }),
        join('2026-12-08T01:04:00Z', 'u3'),
        join('2026-12-08T16:00:00Z', 'u4'), // KST 다음날
      ],
      [],
      { timeZone: TZ, firstUnreadSeq: null, me: 'a' },
    );
    expect(kinds(rows)).toEqual([
      'day',
      'joined(u1)',
      'a',
      'joined(u2)',
      'null',
      'joined(u3)',
      'day',
      'joined(u4)',
    ]);
  });
});

describe('UX-08 시간 표시', () => {
  const now = new Date('2026-12-08T03:00:00Z'); // KST 12:00
  it('오늘 / 어제 / 날짜(요일)', () => {
    expect(dayLabel('2026-12-08T00:00:00Z', TZ, now)).toBe('오늘');
    expect(dayLabel('2026-12-07T05:00:00Z', TZ, now)).toBe('어제');
    expect(dayLabel('2026-12-05T05:00:00Z', TZ, now)).toBe('12월 5일 (토)');
  });
  it('시간은 오전/오후 표기', () => {
    expect(timeLabel('2026-12-08T06:20:00Z', TZ)).toBe('오후 3:20');
  });
});

describe('AUTH-06 시간대 목록', () => {
  it('옛 이름(Asia/Saigon)은 지금 이름으로 바꾸고, 현재 값은 그대로 목록에 남긴다', async () => {
    const { canonicalTimeZone, timeZones } = await import('./format');
    expect(canonicalTimeZone('Asia/Saigon')).toBe('Asia/Ho_Chi_Minh');
    expect(canonicalTimeZone('Asia/Seoul')).toBe('Asia/Seoul');
    const list = timeZones('Asia/Saigon');
    expect(list).toContain('Asia/Ho_Chi_Minh');
    expect(list).toContain('Asia/Saigon');
    expect(new Set(list).size).toBe(list.length);
  });
});
