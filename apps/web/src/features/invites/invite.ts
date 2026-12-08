import { CreateEmailInvitesBody, LIMITS } from '@weave/shared';
import { appUrl } from '../../lib/basePath';

/** WS-03 쉼표·공백·줄바꿈으로 나눈 이메일. 중복은 합치고, 올바르지 않은 주소는 따로 돌려준다 */
export function parseEmails(raw: string): { valid: string[]; invalid: string[] } {
  const parts = raw
    .split(/[\s,;]+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const p of [...new Set(parts)]) {
    const ok = CreateEmailInvitesBody.shape.emails.element.safeParse(p).success;
    (ok ? valid : invalid).push(p);
  }
  return { valid, invalid };
}

export const tooManyEmails = (n: number) => n > LIMITS.inviteEmailsPerRequest;

export const inviteUrl = (token: string, origin = location.origin) =>
  appUrl(`/invite/${token}`, origin);
