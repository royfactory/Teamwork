import { Controller, Delete, Get, HttpCode, Inject, Query, UseGuards } from '@nestjs/common';
import {
  DeleteRecentSearchQuery,
  SearchChannelsQuery,
  SearchFilesQuery,
  SearchMessagesQuery,
  SearchPeopleQuery,
  type RecentSearchesResponse,
  type SearchChannelsResponse,
  type SearchFilesResponse,
  type SearchMessagesResponse,
  type SearchPeopleResponse,
} from '@weave/shared';
import type { Actor } from '../../common/auth/context.js';
import { CurrentActor } from '../../common/auth/decorators.js';
import { WorkspaceGuard } from '../../common/auth/workspace.guard.js';
import type { Connections } from '../../common/infra/connections.js';
import { CONNECTIONS } from '../../common/infra/tokens.js';
import { limitWrite } from '../../common/rate-limit/rate-limit.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { SearchService } from './search.service.js';

@Controller('workspaces/:wid/search')
@UseGuards(WorkspaceGuard)
export class SearchController {
  constructor(
    @Inject(SearchService) private readonly search: SearchService,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  /** SRCH-01/02 메시지 검색 */
  @Get('messages')
  async messages(
    @CurrentActor() a: Actor,
    @Query(new ZodPipe(SearchMessagesQuery)) q: ReturnType<typeof SearchMessagesQuery.parse>,
  ): Promise<SearchMessagesResponse> {
    await limitWrite(this.conn.redis, 'search', a.userId);
    return this.search.messages(a, q);
  }

  /** SRCH-04 */
  @Get('files')
  async files(
    @CurrentActor() a: Actor,
    @Query(new ZodPipe(SearchFilesQuery)) q: ReturnType<typeof SearchFilesQuery.parse>,
  ): Promise<SearchFilesResponse> {
    await limitWrite(this.conn.redis, 'search', a.userId);
    return this.search.files(a, q);
  }

  @Get('channels')
  async channels(
    @CurrentActor() a: Actor,
    @Query(new ZodPipe(SearchChannelsQuery)) q: ReturnType<typeof SearchChannelsQuery.parse>,
  ): Promise<SearchChannelsResponse> {
    await limitWrite(this.conn.redis, 'search', a.userId);
    return this.search.channels(a, q);
  }

  @Get('people')
  async people(
    @CurrentActor() a: Actor,
    @Query(new ZodPipe(SearchPeopleQuery)) q: ReturnType<typeof SearchPeopleQuery.parse>,
  ): Promise<SearchPeopleResponse> {
    await limitWrite(this.conn.redis, 'search', a.userId);
    return this.search.people(a, q);
  }

  /** SRCH-05 최근 검색어 */
  @Get('recent')
  recent(@CurrentActor() a: Actor): Promise<RecentSearchesResponse> {
    return this.search.recent(a);
  }

  @Delete('recent')
  @HttpCode(204)
  async forget(
    @CurrentActor() a: Actor,
    @Query(new ZodPipe(DeleteRecentSearchQuery))
    q: ReturnType<typeof DeleteRecentSearchQuery.parse>,
  ): Promise<void> {
    await this.search.forget(a, q.q);
  }
}
