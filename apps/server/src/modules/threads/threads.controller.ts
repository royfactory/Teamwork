import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ListRepliesQuery,
  ListThreadsQuery,
  MarkThreadReadBody,
  type ListRepliesResponse,
  type ListThreadsResponse,
  type ThreadFollowDto,
  type ThreadReadStateDto,
} from '@weave/shared';
import type { Actor } from '../../common/auth/context.js';
import { CurrentActor } from '../../common/auth/decorators.js';
import { WorkspaceGuard } from '../../common/auth/workspace.guard.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { ThreadsService } from './threads.service.js';

@Controller('workspaces/:wid')
@UseGuards(WorkspaceGuard)
export class ThreadsController {
  constructor(@Inject(ThreadsService) private readonly threads: ThreadsService) {}

  /** THR-01 스레드 답글 */
  @Get('messages/:mid/replies')
  replies(
    @CurrentActor() a: Actor,
    @Param('mid', ParseUUIDPipe) mid: string,
    @Query(new ZodPipe(ListRepliesQuery)) q: ReturnType<typeof ListRepliesQuery.parse>,
  ): Promise<ListRepliesResponse> {
    return this.threads.replies(a, mid, q);
  }

  /** THR-04 팔로우 / 해제 */
  @Put('threads/:rootId/follow')
  follow(
    @CurrentActor() a: Actor,
    @Param('rootId', ParseUUIDPipe) rootId: string,
  ): Promise<ThreadFollowDto> {
    return this.threads.setFollow(a, rootId, true);
  }

  @Delete('threads/:rootId/follow')
  unfollow(
    @CurrentActor() a: Actor,
    @Param('rootId', ParseUUIDPipe) rootId: string,
  ): Promise<ThreadFollowDto> {
    return this.threads.setFollow(a, rootId, false);
  }

  /** THR-05 스레드 모아보기 */
  @Get('threads')
  list(
    @CurrentActor() a: Actor,
    @Query(new ZodPipe(ListThreadsQuery)) q: ReturnType<typeof ListThreadsQuery.parse>,
  ): Promise<ListThreadsResponse> {
    return this.threads.list(a, q);
  }

  /** THR-05 스레드 읽음 */
  @Post('threads/:rootId/read')
  @HttpCode(200)
  read(
    @CurrentActor() a: Actor,
    @Param('rootId', ParseUUIDPipe) rootId: string,
    @Body(new ZodPipe(MarkThreadReadBody)) body: MarkThreadReadBody,
  ): Promise<ThreadReadStateDto> {
    return this.threads.markRead(a, rootId, body.seq);
  }
}
