import type { JobKind } from '@weave/db';
import type { MailProvider } from '@weave/providers';
import type { Redis } from 'ioredis';
import { mailInvite } from './mail.js';
import { notifyMessage, notifyReaction } from './notify.js';
import type { JobHandler } from './runner.js';

export function createJobHandlers(o: {
  redis: Redis;
  mail: MailProvider;
  webOrigin: string;
}): Record<JobKind, JobHandler> {
  return {
    'notify.message': notifyMessage(o.redis),
    'notify.reaction': notifyReaction,
    'mail.invite': mailInvite(o.mail, o.webOrigin),
  };
}
