import { z } from 'zod';
import { LIMITS } from '../constants/limits.js';
import { BrowseChannelDto, ChannelDto } from './channels.js';
import { FileDto, PreviewKind } from './files.js';
import { MessageDto } from './messages.js';
import { UserDto } from './users.js';

// 검색 (SRCH-01, 02, 04, 05). 경로 앞에 /workspaces/:wid 가 붙는다.
// 수식어는 서버가 search-query/parseSearchQuery로 다시 파싱한다(클라이언트가 보낸 구조를 믿지 않는다).
// 권한은 인덱스가 아니라 검색할 때 검사한다: 공개 채널 + 내가 멤버인 비공개 채널·DM (SRCH-06)

export const SearchSort = z.enum(['relevance', 'recent']);
export type SearchSort = z.infer<typeof SearchSort>;

const Q = z.string().trim().min(1).max(LIMITS.searchQueryMaxLength);
const Cursor = z.string().max(500).optional();
const Limit = z.coerce.number().int().min(1).max(50).default(LIMITS.searchPageSize);

/** GET /search/messages?q=&sort=&cursor=&limit= — 보낸 검색어는 최근 검색어(SRCH-05)에 남는다 */
export const SearchMessagesQuery = z.object({
  q: Q,
  sort: SearchSort.default('relevance'),
  cursor: Cursor,
  limit: Limit,
});
export type SearchMessagesQuery = z.input<typeof SearchMessagesQuery>;

/** 본문(contentText) 안에서 검색어가 맞은 구간. JS 문자열 인덱스(UTF-16) 기준 [start, end) */
export const SearchHighlight = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
});
export type SearchHighlight = z.infer<typeof SearchHighlight>;

export const SearchMessageHit = z.object({
  /** 지운 메시지는 나오지 않는다 (MSG-06) */
  message: MessageDto,
  /** 결과 카드의 대화방 표시용 (참여하지 않은 공개 채널도 나온다) */
  channel: ChannelDto,
  highlights: z.array(SearchHighlight),
  /** 스레드 답글인가 (message.threadRootId가 있다) */
  isThreadReply: z.boolean(),
});
export type SearchMessageHit = z.infer<typeof SearchMessageHit>;

export const SearchQueryIssueDto = z.object({
  token: z.string(),
  code: z.enum(['invalid_date', 'unknown_value', 'empty_value', 'unclosed_quote']),
});

/** from:/in: 토큰을 서버가 무엇으로 해석했는지. 아무것도 못 찾으면 ids가 비고 결과도 비어 있다 */
const Resolved = z.object({ token: z.string(), ids: z.array(z.uuid()) });

export const SearchMessagesResponse = z.object({
  hits: z.array(SearchMessageHit),
  nextCursor: z.string().nullable(),
  resolved: z.object({
    /** from:@이름 → 사용자 ID */
    from: z.array(Resolved),
    /** in:#채널 → 채널 ID (접근할 수 있는 것만) */
    inChannels: z.array(Resolved),
    /** in:@이름 → 그 사람과의 DM 채널 ID */
    inUsers: z.array(Resolved),
  }),
  /** 무시한 수식어 (잘못된 날짜 등) */
  issues: z.array(SearchQueryIssueDto),
  /** 검색어가 1글자라 최근 90일로 범위를 줄였다 (05 §4.5) */
  narrowedToRecent: z.boolean(),
});
export type SearchMessagesResponse = z.infer<typeof SearchMessagesResponse>;

/** GET /search/files?q=&kind=&cursor=&limit= — 파일명으로 찾는다. kind는 미리보기 종류(형식)로 거른다 (SRCH-04) */
export const SearchFilesQuery = z.object({
  q: Q,
  kind: PreviewKind.optional(),
  cursor: Cursor,
  limit: Limit,
});
export type SearchFilesQuery = z.input<typeof SearchFilesQuery>;
export const SearchFilesResponse = z.object({
  files: z.array(FileDto),
  nextCursor: z.string().nullable(),
});
export type SearchFilesResponse = z.infer<typeof SearchFilesResponse>;

/** GET /search/channels?q= — 이름·주제·설명. 공개 채널 + 내 비공개 채널 */
export const SearchChannelsQuery = z.object({ q: Q, cursor: Cursor, limit: Limit });
export type SearchChannelsQuery = z.input<typeof SearchChannelsQuery>;
export const SearchChannelsResponse = z.object({
  channels: z.array(BrowseChannelDto),
  nextCursor: z.string().nullable(),
});
export type SearchChannelsResponse = z.infer<typeof SearchChannelsResponse>;

/** GET /search/people?q= — 이름·표시 이름·직함. 워크스페이스 활성 멤버 */
export const SearchPeopleQuery = z.object({ q: Q, cursor: Cursor, limit: Limit });
export type SearchPeopleQuery = z.input<typeof SearchPeopleQuery>;
export const SearchPeopleResponse = z.object({
  users: z.array(UserDto),
  nextCursor: z.string().nullable(),
});
export type SearchPeopleResponse = z.infer<typeof SearchPeopleResponse>;

/** GET /search/recent — 최근 검색어 10개, 최근 순 (SRCH-05) */
export const RecentSearchesResponse = z.object({
  queries: z
    .array(z.object({ query: z.string(), searchedAt: z.iso.datetime() }))
    .max(LIMITS.recentSearchesMax),
});
export type RecentSearchesResponse = z.infer<typeof RecentSearchesResponse>;

/** DELETE /search/recent?q= — 하나 지우기 (q가 없으면 400). 204 */
export const DeleteRecentSearchQuery = z.object({ q: Q });
export type DeleteRecentSearchQuery = z.input<typeof DeleteRecentSearchQuery>;
