import { z } from 'zod';
import { LIMITS } from '../constants/limits.js';

export const ChannelType = z.enum(['public', 'private', 'dm', 'group_dm']);
export type ChannelType = z.infer<typeof ChannelType>;

export const ChannelDto = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  type: ChannelType,
  name: z.string().nullable(),
  topic: z.string().nullable(),
  purpose: z.string().nullable(),
  isGeneral: z.boolean(),
  createdBy: z.uuid(),
  archivedAt: z.iso.datetime().nullable(),
  memberCount: z.number().int(),
  lastSeq: z.number().int(),
  lastMessageAt: z.iso.datetime().nullable(),
  /** DM/그룹 DM의 멤버 (사이드바 표시용). 채널이면 null */
  dmUserIds: z.array(z.uuid()).nullable(),
});
export type ChannelDto = z.infer<typeof ChannelDto>;

export const ChannelNotify = z.enum(['default', 'all', 'mentions', 'none']);

/** 사이드바 항목 = 채널 + 내 읽음 상태 (CH-08, NOTI-01) */
export const SidebarChannelDto = ChannelDto.extend({
  lastUnreadSeq: z.number().int(),
  lastReadSeq: z.number().int(),
  hasUnread: z.boolean(),
  mentionCount: z.number().int(),
  muted: z.boolean(),
  notify: ChannelNotify,
});
export type SidebarChannelDto = z.infer<typeof SidebarChannelDto>;

/** POST /channels (CH-01). 이름 정규화는 서버가 normalizeChannelName으로 한 번 더 한다 */
export const CreateChannelBody = z.object({
  name: z.string().min(1).max(200),
  type: z.enum(['public', 'private']),
  purpose: z.string().trim().max(LIMITS.channelPurposeMaxLength).optional(),
  memberIds: z.array(z.uuid()).max(500).optional(),
});
export type CreateChannelBody = z.input<typeof CreateChannelBody>;

/** PATCH /channels/:cid (CH-02) */
export const UpdateChannelBody = z
  .object({
    name: z.string().min(1).max(200),
    topic: z.string().trim().max(LIMITS.channelTopicMaxLength),
    purpose: z.string().trim().max(LIMITS.channelPurposeMaxLength),
  })
  .partial();
export type UpdateChannelBody = z.input<typeof UpdateChannelBody>;

/** GET /channels (CH-03 채널 브라우저) */
export const ChannelBrowserQuery = z.object({
  q: z.string().trim().max(80).optional(),
  sort: z.enum(['name', 'members', 'recent']).default('name'),
  archived: z.enum(['true', 'false']).default('false'),
});
export type ChannelBrowserQuery = z.input<typeof ChannelBrowserQuery>;

export const BrowseChannelDto = ChannelDto.extend({ joined: z.boolean() });
export type BrowseChannelDto = z.infer<typeof BrowseChannelDto>;

export const AddMembersBody = z.object({ userIds: z.array(z.uuid()).min(1).max(500) });
export type AddMembersBody = z.infer<typeof AddMembersBody>;

export const ChannelMemberDto = z.object({ userId: z.uuid(), joinedAt: z.iso.datetime() });
export type ChannelMemberDto = z.infer<typeof ChannelMemberDto>;

/** PATCH /channels/:cid/me (CH-08 음소거, NOTI-03 대화방별 알림) */
export const UpdateChannelPrefsBody = z
  .object({ muted: z.boolean(), notify: ChannelNotify })
  .partial()
  .refine((b) => b.muted !== undefined || b.notify !== undefined, '바꿀 값이 없습니다');
export type UpdateChannelPrefsBody = z.infer<typeof UpdateChannelPrefsBody>;

export const ChannelPrefsDto = z.object({
  channelId: z.uuid(),
  muted: z.boolean(),
  notify: ChannelNotify,
});
export type ChannelPrefsDto = z.infer<typeof ChannelPrefsDto>;

/** POST /conversations/dm (CH-06, CH-07): 상대 1명 → DM, 2~8명 → 그룹 DM, 빈 배열 → 나에게 보내기 */
export const OpenDmBody = z.object({
  userIds: z.array(z.uuid()).max(LIMITS.groupDmMaxMembers - 1),
});
export type OpenDmBody = z.infer<typeof OpenDmBody>;
