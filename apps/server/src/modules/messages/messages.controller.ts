import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  docMentions,
  EditMessageBody,
  type Doc,
  ListMessagesQuery,
  MarkReadBody,
  MarkUnreadBody,
  SendMessageBody,
  type ListMessagesResponse,
  type MessageDto,
  type ReadAllResponse,
  type ReadStateDto,
} from '@weave/shared';
import type { FastifyReply } from 'fastify';
import type { Actor } from '../../common/auth/context.js';
import { CurrentActor } from '../../common/auth/decorators.js';
import { WorkspaceGuard } from '../../common/auth/workspace.guard.js';
import { CONNECTIONS } from '../../common/infra/tokens.js';
import type { Connections } from '../../common/infra/connections.js';
import { limitWrite, rateLimit } from '../../common/rate-limit/rate-limit.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { MessagesService } from './messages.service.js';

@Controller('workspaces/:wid')
@UseGuards(WorkspaceGuard)
export class MessagesController {
  constructor(
    @Inject(MessagesService) private readonly messages: MessagesService,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  /** MSG-03 @channel/@here가 든 전송·편집은 사용자별로 따로 제한한다 (한 번에 많은 사람에게 알림이 간다) */
  private async limitBroadcast(a: Actor, doc: Doc) {
    const m = docMentions(doc);
    if (m.channel || m.here) await limitWrite(this.conn.redis, 'mention-broadcast', a.userId);
  }

  @Get('channels/:cid/messages')
  list(
    @CurrentActor() a: Actor,
    @Param('cid', ParseUUIDPipe) cid: string,
    @Query(new ZodPipe(ListMessagesQuery)) q: ReturnType<typeof ListMessagesQuery.parse>,
  ): Promise<ListMessagesResponse> {
    return this.messages.list(a, cid, q);
  }

  /** MSG-01: 새로 만들면 201, 같은 clientMsgId 재전송이면 200 */
  @Post('channels/:cid/messages')
  async send(
    @CurrentActor() a: Actor,
    @Param('cid', ParseUUIDPipe) cid: string,
    @Body(new ZodPipe(SendMessageBody)) body: SendMessageBody,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<MessageDto> {
    await rateLimit(this.conn.redis, 'msg', a.userId, 5, 1); // 사용자당 초당 5건 (ADM-04)
    await this.limitBroadcast(a, body.contentJson);
    const { message, created } = await this.messages.send(a, cid, body);
    reply.status(created ? 201 : 200);
    return message;
  }

  @Post('channels/:cid/read')
  @HttpCode(200)
  read(
    @CurrentActor() a: Actor,
    @Param('cid', ParseUUIDPipe) cid: string,
    @Body(new ZodPipe(MarkReadBody)) body: MarkReadBody,
  ): Promise<ReadStateDto> {
    return this.messages.markRead(a, cid, body.seq);
  }

  /** NOTI-01 여기부터 안 읽음으로 표시 */
  @Post('channels/:cid/unread')
  @HttpCode(200)
  unread(
    @CurrentActor() a: Actor,
    @Param('cid', ParseUUIDPipe) cid: string,
    @Body(new ZodPipe(MarkUnreadBody)) body: MarkUnreadBody,
  ): Promise<ReadStateDto> {
    return this.messages.markUnread(a, cid, body.seq);
  }

  /** NOTI-01 Shift+Esc 워크스페이스 전체 읽음 */
  @Post('read-all')
  @HttpCode(200)
  readAll(@CurrentActor() a: Actor): Promise<ReadAllResponse> {
    return this.messages.readAll(a);
  }

  @Get('messages/:mid')
  get(@CurrentActor() a: Actor, @Param('mid', ParseUUIDPipe) mid: string): Promise<MessageDto> {
    return this.messages.get(a, mid);
  }

  @Patch('messages/:mid')
  async edit(
    @CurrentActor() a: Actor,
    @Param('mid', ParseUUIDPipe) mid: string,
    @Body(new ZodPipe(EditMessageBody)) body: EditMessageBody,
  ): Promise<MessageDto> {
    // 편집도 message.updated로 퍼지므로 전송과 같은 수준으로 제한한다 (ADM-04)
    await rateLimit(this.conn.redis, 'msg-edit', a.userId, 5, 1);
    await this.limitBroadcast(a, body.contentJson);
    return this.messages.edit(a, mid, body.contentJson);
  }

  @Delete('messages/:mid')
  @HttpCode(204)
  async remove(@CurrentActor() a: Actor, @Param('mid', ParseUUIDPipe) mid: string): Promise<void> {
    await this.messages.delete(a, mid);
  }
}
