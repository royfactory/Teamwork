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
  UseGuards,
} from '@nestjs/common';
import {
  CreateEmailInvitesBody,
  CreateInviteLinkBody,
  InviteToken,
  type AcceptInviteResponse,
  type CreateEmailInvitesResponse,
  type InviteLinkDto,
  type InvitePreviewDto,
} from '@weave/shared';
import type { Actor, AuthUser } from '../../common/auth/context.js';
import { CurrentActor, CurrentUser } from '../../common/auth/decorators.js';
import { WorkspaceGuard } from '../../common/auth/workspace.guard.js';
import type { Connections } from '../../common/infra/connections.js';
import { CONNECTIONS } from '../../common/infra/tokens.js';
import { limitWrite } from '../../common/rate-limit/rate-limit.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { InvitesService } from './invites.service.js';

/** WS-03 초대 관리 (워크스페이스 멤버) */
@Controller('workspaces/:wid')
@UseGuards(WorkspaceGuard)
export class WorkspaceInvitesController {
  constructor(
    @Inject(InvitesService) private readonly invites: InvitesService,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  @Post('invites')
  @HttpCode(200)
  async inviteEmails(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(CreateEmailInvitesBody))
    body: ReturnType<typeof CreateEmailInvitesBody.parse>,
  ): Promise<CreateEmailInvitesResponse> {
    await limitWrite(this.conn.redis, 'invite-create', a.userId);
    return this.invites.inviteEmails(a, body.emails);
  }

  @Get('invite-links')
  listLinks(@CurrentActor() a: Actor): Promise<InviteLinkDto[]> {
    return this.invites.listLinks(a);
  }

  @Post('invite-links')
  async createLink(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(CreateInviteLinkBody)) body: CreateInviteLinkBody,
  ): Promise<InviteLinkDto> {
    await limitWrite(this.conn.redis, 'invite-create', a.userId);
    return this.invites.createLink(a, body);
  }

  @Delete('invite-links/:id')
  @HttpCode(204)
  async revokeLink(
    @CurrentActor() a: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.invites.revokeLink(a, id);
  }
}

/** WS-03 초대 확인·수락 (로그인 필요, 워크스페이스 멤버가 아니어도 된다) */
@Controller('invites/:token')
export class InviteAcceptController {
  constructor(
    @Inject(InvitesService) private readonly invites: InvitesService,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  @Get()
  async preview(
    @CurrentUser() me: AuthUser,
    @Param('token', new ZodPipe(InviteToken)) token: string,
  ): Promise<InvitePreviewDto> {
    await limitWrite(this.conn.redis, 'invite-accept', me.userId);
    return this.invites.preview(me, token);
  }

  @Post('accept')
  @HttpCode(200)
  async accept(
    @CurrentUser() me: AuthUser,
    @Param('token', new ZodPipe(InviteToken)) token: string,
  ): Promise<AcceptInviteResponse> {
    await limitWrite(this.conn.redis, 'invite-accept', me.userId);
    return this.invites.accept(me, token);
  }
}
