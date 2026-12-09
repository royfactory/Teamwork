import { Module } from '@nestjs/common';
import { ActivityController, ActivityService } from './activity/activity.js';
import { ChannelsController } from './channels/channels.controller.js';
import { ChannelsService } from './channels/channels.service.js';
import { DraftsController, DraftsService } from './drafts/drafts.js';
import { FilesController } from './files/files.controller.js';
import { FilesService } from './files/files.service.js';
import {
  MeNotificationsController,
  WorkspaceNotificationsController,
} from './notifications/notifications.controller.js';
import { SearchController } from './search/search.controller.js';
import { SearchService } from './search/search.service.js';
import { SyncController, SyncService } from './sync/sync.js';
import { AvatarController } from './users/avatar.controller.js';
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
import {
  WorkspaceAdminController,
  WorkspaceIconController,
} from './workspaces/workspace-admin.controller.js';
import { WorkspaceAdminService } from './workspaces/workspace-admin.service.js';

@Module({
  controllers: [
    WorkspacesController,
    WorkspaceAdminController,
    WorkspaceIconController,
    ChannelsController,
    MessagesController,
    ThreadsController,
    ReactionsController,
    DraftsController,
    ActivityController,
    QuickSwitchController,
    WorkspaceInvitesController,
    InviteAcceptController,
    FilesController,
    SearchController,
    WorkspaceNotificationsController,
    MeNotificationsController,
    AvatarController,
    SyncController,
  ],
  providers: [
    ChannelsService,
    MessagesService,
    ThreadsService,
    ReactionsService,
    DraftsService,
    ActivityService,
    InvitesService,
    FilesService,
    SearchService,
    SyncService,
    WorkspaceAdminService,
  ],
})
export class DomainModule {}
