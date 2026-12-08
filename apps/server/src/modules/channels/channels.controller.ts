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
  UseGuards,
} from '@nestjs/common';
import {
  AddMembersBody,
  ChannelBrowserQuery,
  CreateChannelBody,
  OpenDmBody,
  UpdateChannelBody,
  UpdateChannelPrefsBody,
  type BrowseChannelDto,
  type ChannelDto,
  type ChannelPrefsDto,
  type ChannelMemberDto,
} from '@weave/shared';
import type { Actor } from '../../common/auth/context.js';
import { CurrentActor } from '../../common/auth/decorators.js';
import { WorkspaceGuard } from '../../common/auth/workspace.guard.js';
import type { Connections } from '../../common/infra/connections.js';
import { CONNECTIONS } from '../../common/infra/tokens.js';
import { limitWrite } from '../../common/rate-limit/rate-limit.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { ChannelsService } from './channels.service.js';

@Controller('workspaces/:wid')
@UseGuards(WorkspaceGuard)
export class ChannelsController {
  constructor(
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  @Get('channels')
  browse(
    @CurrentActor() a: Actor,
    @Query(new ZodPipe(ChannelBrowserQuery)) q: ReturnType<typeof ChannelBrowserQuery.parse>,
  ): Promise<BrowseChannelDto[]> {
    return this.channels.browse(a, q);
  }

  @Post('channels')
  async create(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(CreateChannelBody)) body: ReturnType<typeof CreateChannelBody.parse>,
  ): Promise<ChannelDto> {
    await limitWrite(this.conn.redis, 'channel-create', a.userId);
    return this.channels.create(a, body);
  }

  @Get('channels/:cid')
  get(@CurrentActor() a: Actor, @Param('cid', ParseUUIDPipe) cid: string): Promise<ChannelDto> {
    return this.channels.get(a, cid);
  }

  @Patch('channels/:cid')
  update(
    @CurrentActor() a: Actor,
    @Param('cid', ParseUUIDPipe) cid: string,
    @Body(new ZodPipe(UpdateChannelBody)) body: ReturnType<typeof UpdateChannelBody.parse>,
  ): Promise<ChannelDto> {
    return this.channels.update(a, cid, body);
  }

  @Post('channels/:cid/archive')
  @HttpCode(200)
  archive(@CurrentActor() a: Actor, @Param('cid', ParseUUIDPipe) cid: string): Promise<ChannelDto> {
    return this.channels.setArchived(a, cid, true);
  }

  @Post('channels/:cid/unarchive')
  @HttpCode(200)
  unarchive(
    @CurrentActor() a: Actor,
    @Param('cid', ParseUUIDPipe) cid: string,
  ): Promise<ChannelDto> {
    return this.channels.setArchived(a, cid, false);
  }

  /** CH-02 공개 → 비공개 전환 (관리자·소유자) */
  @Post('channels/:cid/make-private')
  @HttpCode(200)
  makePrivate(
    @CurrentActor() a: Actor,
    @Param('cid', ParseUUIDPipe) cid: string,
  ): Promise<ChannelDto> {
    return this.channels.makePrivate(a, cid);
  }

  /** CH-08 음소거 · NOTI-03 대화방별 알림 */
  @Patch('channels/:cid/me')
  updatePrefs(
    @CurrentActor() a: Actor,
    @Param('cid', ParseUUIDPipe) cid: string,
    @Body(new ZodPipe(UpdateChannelPrefsBody)) body: UpdateChannelPrefsBody,
  ): Promise<ChannelPrefsDto> {
    return this.channels.updatePrefs(a, cid, body);
  }

  @Post('channels/:cid/join')
  @HttpCode(200)
  join(@CurrentActor() a: Actor, @Param('cid', ParseUUIDPipe) cid: string): Promise<ChannelDto> {
    return this.channels.join(a, cid);
  }

  @Get('channels/:cid/members')
  members(
    @CurrentActor() a: Actor,
    @Param('cid', ParseUUIDPipe) cid: string,
  ): Promise<ChannelMemberDto[]> {
    return this.channels.members(a, cid);
  }

  @Post('channels/:cid/members')
  @HttpCode(200)
  async addMembers(
    @CurrentActor() a: Actor,
    @Param('cid', ParseUUIDPipe) cid: string,
    @Body(new ZodPipe(AddMembersBody)) body: AddMembersBody,
  ): Promise<ChannelDto> {
    await limitWrite(this.conn.redis, 'channel-add-members', a.userId);
    return this.channels.addMembers(a, cid, body);
  }

  @Delete('channels/:cid/members/:uid')
  @HttpCode(204)
  async removeMember(
    @CurrentActor() a: Actor,
    @Param('cid', ParseUUIDPipe) cid: string,
    @Param('uid', ParseUUIDPipe) uid: string,
  ): Promise<void> {
    await this.channels.removeMember(a, cid, uid);
  }

  @Post('conversations/dm')
  @HttpCode(200)
  async openDm(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(OpenDmBody)) body: OpenDmBody,
  ): Promise<ChannelDto> {
    await limitWrite(this.conn.redis, 'dm-open', a.userId);
    return this.channels.openDm(a, body.userIds);
  }
}
