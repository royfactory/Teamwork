import { z } from 'zod';
import { ChannelDto, ChannelPrefsDto } from '../schemas/channels.js';
import { ActivityCreatedPayload, ActivityReadStateDto } from '../schemas/activity.js';
import { EmojiShortcode } from '../schemas/doc.js';
import { DraftUpdatedPayload } from '../schemas/drafts.js';
import { MessageDto, ReadStateDto, ThreadFollowDto } from '../schemas/messages.js';
import { ThreadReadStateDto, ThreadSummaryDto } from '../schemas/threads.js';
import { MeUpdatedPayload, UserDto } from '../schemas/users.js';
import { WorkspaceInfoDto, WorkspaceRole } from '../schemas/workspaces.js';

// 실시간 이벤트 카탈로그 (04 §7.3). 새 이벤트는 add-realtime-event 스킬로 추가한다.
// 모두 DB(events)에 기록되고 seq가 있다. 기록하지 않는 입력 중·프레즌스는 protocol.ts의 ephemeral 프레임이다.

export const Audience = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('workspace') }),
  z.object({ kind: z.literal('channel'), channelId: z.uuid() }),
  z.object({ kind: z.literal('user'), userId: z.uuid() }),
]);
export type Audience = z.infer<typeof Audience>;

export const EVENT_PAYLOADS = {
  'message.created': z.object({ message: MessageDto }),
  'message.updated': z.object({ message: MessageDto }),
  'message.deleted': z.object({ message: MessageDto, hard: z.boolean() }),
  'channel.created': z.object({ channel: ChannelDto }),
  /** CH-02 이름·주제 변경. CH-06 1:1 DM 상대의 비활성화·재활성화·나가기·재가입 때도 온다 (channel.readOnlyReason이 바뀜) */
  'channel.updated': z.object({ channel: ChannelDto }),
  'channel.archived': z.object({ channel: ChannelDto }),
  'channel.unarchived': z.object({ channel: ChannelDto }),
  'channel.member_joined': z.object({ channel: ChannelDto, userIds: z.array(z.uuid()) }),
  'channel.member_left': z.object({ channel: ChannelDto, userIds: z.array(z.uuid()) }),
  /** 읽음 위치의 권위 있는 값. 앞으로도 뒤로도(안 읽음으로 표시) 움직일 수 있다. 클라이언트는 max가 아니라 이 값으로 덮어쓴다 */
  'read_state.updated': ReadStateDto,
  /** 본인의 다른 기기에 대화방 설정(음소거·알림) 동기화 */
  'channel.prefs_updated': ChannelPrefsDto,
  /** AUTH-06 프로필, PRES-03 상태 메시지(설정·지움·만료) */
  'user.updated': z.object({ user: UserDto }),
  /**
   * UX-07 본인만 보는 설정(화면 언어 locale)이 바뀜 (본인, 활성 멤버인 워크스페이스마다 하나씩 — 같은 값이라 여러 번 받아도 된다).
   * 다른 기기는 받은 값으로 덮어쓴다. locale은 user.updated(UserDto)에 싣지 않는다
   */
  'me.updated': MeUpdatedPayload,

  // ── M2 ──
  /** MSG-07 (대화방 멤버). count는 이 이모지의 권위 있는 총 개수. 0이면 요약에서 뺀다 */
  'reaction.added': ReactionChange(),
  'reaction.removed': ReactionChange(),
  /** THR-02 답글이 생기거나 지워지면 루트 요약 갱신 (대화방 멤버) */
  'thread.updated': ThreadSummaryDto,
  /** THR-04 팔로우·해제를 본인의 다른 기기에 동기화 (본인) */
  'thread_follow.updated': ThreadFollowDto,
  /** THR-05 스레드 읽음 위치 (본인, 권위 있는 값) */
  'thread_read.updated': ThreadReadStateDto,
  /** NOTI-02 새 Activity 또는 리액션 묶음 갱신 (본인) */
  'activity.created': ActivityCreatedPayload,
  /** NOTI-02 Activity 읽음 (본인, 권위 있는 값) */
  'activity.read': ActivityReadStateDto,
  /** MSG-10 임시 저장 변경 (본인의 다른 기기) */
  'draft.updated': DraftUpdatedPayload,
  /** WS-03 초대를 수락해 새 멤버가 들어옴 (워크스페이스 전체). 사용자 목록에 추가한다 */
  'member.joined': z.object({ user: UserDto }),

  // ── ADM ──
  /** WS-05 이름·slug·아이콘·설정·소유자가 바뀜 (워크스페이스 전체) */
  'workspace.updated': z.object({ workspace: WorkspaceInfoDto }),
  /** ADM-01 역할 변경·소유권 이전 (워크스페이스 전체). 내 역할이면 관리 메뉴를 다시 그린다 */
  'member.role_changed': z.object({ userId: z.uuid(), role: WorkspaceRole }),
  /**
   * ADM-02 비활성화 (워크스페이스 전체, 본인 포함). 이름 옆 "(비활성화됨)", 멘션 자동완성·DM 대상에서 뺀다.
   * 본인 연결은 이 이벤트(userId = 나)를 마지막으로 그 워크스페이스 이벤트가 끊긴다. 연결은 닫히지 않는다 —
   * 클라이언트는 이 이벤트를 "그 워크스페이스에서 빠짐" 신호로 보고 레일에서 지운다 (다른 워크스페이스는 그대로)
   */
  'member.deactivated': z.object({ userId: z.uuid() }),
  /** ADM-02 재활성화 (워크스페이스 전체). 활성 사용자 목록으로 되돌린다 */
  'member.reactivated': z.object({ user: UserDto, role: WorkspaceRole }),
  /** WS-06 나가기 (워크스페이스 전체, 본인 포함). 본인 연결은 이 이벤트 뒤 그 워크스페이스 구독이 끊긴다 */
  'member.left': z.object({ userId: z.uuid() }),
} as const;

function ReactionChange() {
  return z.object({
    messageId: z.uuid(),
    channelId: z.uuid(),
    /** 답글의 리액션이면 루트 ID (스레드 패널 캐시를 고친다) */
    threadRootId: z.uuid().nullable(),
    emoji: EmojiShortcode,
    userId: z.uuid(),
    count: z.number().int().nonnegative(),
  });
}

export type EventType = keyof typeof EVENT_PAYLOADS;
export type EventPayload<T extends EventType> = z.infer<(typeof EVENT_PAYLOADS)[T]>;
export const EVENT_TYPES = Object.keys(EVENT_PAYLOADS) as EventType[];

type EventOf<T extends EventType> = { wid: string; seq: number; type: T; data: EventPayload<T> };

/** 모든 기록 이벤트. 서버가 발행하고 웹 리듀서가 처리한다 */
export type WeaveEvent = { [T in EventType]: EventOf<T> }[EventType];
