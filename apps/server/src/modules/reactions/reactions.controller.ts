import {
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ReactionEmojiParam,
  ReactionUsersQuery,
  type ReactionResultDto,
  type ReactionUsersResponse,
} from '@weave/shared';
import type { Actor } from '../../common/auth/context.js';
import { CurrentActor } from '../../common/auth/decorators.js';
import { WorkspaceGuard } from '../../common/auth/workspace.guard.js';
import type { Connections } from '../../common/infra/connections.js';
import { CONNECTIONS } from '../../common/infra/tokens.js';
import { limitWrite } from '../../common/rate-limit/rate-limit.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { ReactionsService } from './reactions.service.js';

@Controller('workspaces/:wid/messages/:mid/reactions/:emoji')
@UseGuards(WorkspaceGuard)
export class ReactionsController {
  constructor(
    @Inject(ReactionsService) private readonly reactions: ReactionsService,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  /** MSG-07 추가 (멱등) */
  @Put()
  async add(
    @CurrentActor() a: Actor,
    @Param('mid', ParseUUIDPipe) mid: string,
    @Param('emoji', new ZodPipe(ReactionEmojiParam)) emoji: string,
  ): Promise<ReactionResultDto> {
    await limitWrite(this.conn.redis, 'reaction', a.userId);
    return this.reactions.add(a, mid, emoji);
  }

  /** MSG-07 취소 (멱등) */
  @Delete()
  async remove(
    @CurrentActor() a: Actor,
    @Param('mid', ParseUUIDPipe) mid: string,
    @Param('emoji', new ZodPipe(ReactionEmojiParam)) emoji: string,
  ): Promise<ReactionResultDto> {
    await limitWrite(this.conn.redis, 'reaction', a.userId);
    return this.reactions.remove(a, mid, emoji);
  }

  @Get('users')
  users(
    @CurrentActor() a: Actor,
    @Param('mid', ParseUUIDPipe) mid: string,
    @Param('emoji', new ZodPipe(ReactionEmojiParam)) emoji: string,
    @Query(new ZodPipe(ReactionUsersQuery)) q: ReturnType<typeof ReactionUsersQuery.parse>,
  ): Promise<ReactionUsersResponse> {
    return this.reactions.users(a, mid, emoji, q);
  }
}
