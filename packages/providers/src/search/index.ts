import { createPostgresSearchProvider, type SqlPool } from './postgres.js';

export { SearchCursorError, SearchTimeoutError } from './errors.js';

// SearchProvider (04 §8.4·§9, 02 §5). 개발·MVP: PostgreSQL + pg_bigm, 규모가 커지면 Meilisearch.
// 권한 범위(access)와 workspaceId는 서버가 정해서 넘긴다. 구현체는 그 범위 밖의 메시지를 돌려주면 안 된다(SRCH-06, ADM-03).
// 수식어 해석(이름 → ID), 날짜 문자열 검증, 결과 조립(MessageDto)은 서버가 한다. 구현체는 순서가 정해진 메시지 ID만 돌려준다.

/** 인덱스에 넣을 메시지 (외부 엔진용. postgres는 messages 테이블 자체가 인덱스라 쓰지 않는다) */
export interface MessageDoc {
  id: string;
  workspaceId: string;
  channelId: string;
  userId: string | null;
  contentText: string;
  threadRootId: string | null;
  hasFiles: boolean;
  hasLinks: boolean;
  createdAt: Date;
}

/** 메시지 검색 조건 (모두 AND) */
export interface MessageSearchQuery {
  workspaceId: string;
  /**
   * 권한 범위: 공개 채널 + 이 사용자가 **지금** 활성 멤버인 대화방 (SRCH-06).
   * postgres는 쿼리 안 하위 쿼리로 검사한다(멤버십 변경과 검사 사이 틈이 없다, 04 §8.4 보정)
   */
  access: { userId: string };
  /** 본문에 모두 들어 있어야 하는 단어·문구 (빈 배열이면 다른 조건만으로 최신순) */
  needles: string[];
  /** 작성자 (from:) */
  fromUserIds?: string[];
  /** 대화방 (in:) — 서버가 권한 안에서 해석한 ID */
  channelIds?: string[];
  /** YYYY-MM-DD, `timezone` 기준 날짜 경계: before = D 0시 이전, after = D 다음 날 0시 이후, on = D 하루 */
  before?: string | null;
  after?: string | null;
  on?: string | null;
  /** 검색하는 사람의 시간대 (IANA) */
  timezone: string;
  hasFile?: boolean;
  hasLink?: boolean;
  /** 스레드 답글만 (is:thread) */
  isThread?: boolean;
  /** 최근 n일로 좁힌다 (1글자 검색어, 05 §4.5) */
  recentDays?: number;
}

export interface SearchPage {
  /** relevance: 유사도 × 최신성 (needles가 없으면 recent로 처리) */
  sort: 'relevance' | 'recent';
  /** 이전 결과의 nextCursor (구현체마다 형식이 다르다, 불투명 값) */
  cursor?: string | undefined;
  limit: number;
}

export interface MessageSearchResult {
  /** 정렬된 메시지 ID */
  ids: string[];
  nextCursor: string | null;
}

export interface SearchProvider {
  readonly driver: SearchDriver;
  /** 작성·편집 반영 (postgres: 같은 트랜잭션의 GIN 인덱스로 바로 반영되므로 아무것도 하지 않는다) */
  indexMessage(doc: MessageDoc): Promise<void>;
  /** 삭제 반영 (postgres: deleted_at으로 바로 빠지므로 아무것도 하지 않는다) */
  removeMessage(workspaceId: string, id: string): Promise<void>;
  searchMessages(q: MessageSearchQuery, page: SearchPage): Promise<MessageSearchResult>;
}

export type SearchDriver = 'postgres';

export interface SearchEnv {
  driver: SearchDriver;
  /** postgres: 연결 풀 (pg.Pool과 호환) */
  pool?: SqlPool;
  /** 검색 쿼리 한 번의 상한 (statement_timeout, 기본 3초) */
  timeoutMs?: number;
}

/** 검색 쿼리 한 번의 기본 상한 (04 §8.4) */
export const SEARCH_TIMEOUT_MS = 3_000;

export function createSearchProvider(env: SearchEnv): SearchProvider {
  switch (env.driver) {
    case 'postgres':
      if (!env.pool) throw new Error('postgres 검색에는 DB 연결 풀이 필요합니다');
      return createPostgresSearchProvider(env.pool, env.timeoutMs ?? SEARCH_TIMEOUT_MS);
  }
}

export type { SqlConnection, SqlPool } from './postgres.js';
