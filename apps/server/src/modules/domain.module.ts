import { Module } from '@nestjs/common';
import { ActivityController, ActivityService } from './activity/activity.js';
import { ChannelsController } from './channels/channels.controller.js';
import { ChannelsService } from './channels/channels.service.js';
import { DraftsController, DraftsService } from './drafts/drafts.js';
import {
  InviteAcceptController,
  WorkspaceInvitesController,
} from './invites/invites.controller.js';
import { InvitesService } from './invites/invites.service.js';
import { MessagesController } from './messages/messages.controller.js';
import { MessagesService } from './messages/messages.service.js';
import { ReactionsController } from './reactions/reactions.controller.js';
import { ReactionsService } from './reactions/reactions.service.js';
import { QuickSwitchController } from './search/quick-switch.js';
import { ThreadsController } from './threads/threads.controller.js';
import { ThreadsService } from './threads/threads.service.js';
import { WorkspacesController } from './workspaces/workspaces.controller.js';

@Module({
  controllers: [
    WorkspacesController,
    ChannelsController,
    MessagesController,
    ThreadsController,
    ReactionsController,
    DraftsController,
    ActivityController,
    QuickSwitchController,
    WorkspaceInvitesController,
    InviteAcceptController,
  ],
  providers: [
    ChannelsService,
    MessagesService,
    ThreadsService,
    ReactionsService,
    DraftsService,
    ActivityService,
    InvitesService,
  ],
})
export class DomainModule {}
