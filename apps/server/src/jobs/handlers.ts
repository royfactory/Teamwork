import type { Database, JobKind } from '@weave/db';
import type { MailProvider, PushProvider, StorageProvider } from '@weave/providers';
import type { Redis } from 'ioredis';
import { notifyEmail } from './email.js';
import { processAvatar, processFile, processWorkspaceIcon } from './files.js';
import { mailInvite } from './mail.js';
import { notifyMessage, notifyReaction } from './notify.js';
import { sendPushJob } from './push.js';
import type { AnyJobHandler } from './runner.js';

export function createJobHandlers(o: {
  db: Database;
  redis: Redis;
  mail: MailProvider;
  storage: StorageProvider;
  push: PushProvider;
  webOrigin: string;
  unsubscribeSecret: string;
}): Record<JobKind, AnyJobHandler> {
  return {
    'notify.message': notifyMessage({ redis: o.redis }),
    'notify.reaction': notifyReaction,
    'mail.invite': mailInvite(o.mail, o.webOrigin),
    'file.process': processFile(o.storage),
    'avatar.process': processAvatar(o.storage),
    'workspace_icon.process': processWorkspaceIcon(o.storage),
    'notify.push': sendPushJob(o.db, o.push, o.redis),
    'notify.email': notifyEmail(o.mail, {
      webOrigin: o.webOrigin,
      unsubscribeSecret: o.unsubscribeSecret,
    }),
  };
}
