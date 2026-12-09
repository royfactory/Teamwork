import { createHash } from 'node:crypto';
import { workspaceInvites } from '@weave/db';
import type { MailProvider } from '@weave/providers';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { MailInviteJob } from '../modules/invites/invites.service.js';
import type { JobHandler } from './runner.js';

/**
 * 메일에 넣는 사용자 입력(워크스페이스 이름, 초대한 사람 이름)을 무력화한다 (WS-03 피싱 방지).
 * 줄바꿈·제어 문자를 지우고 길이를 자르며, 메일 앱이 링크로 인식하지 않도록 `://`, `.`, `@`를 바꾼다
 */
export function defang(value: string, max: number): string {
  // 제어 문자를 일부러 찾아 지운다 (헤더·본문 주입 방지)
  // eslint-disable-next-line no-control-regex
  const flat = value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();
  const cut = [...flat].length > max ? `${[...flat].slice(0, max - 1).join('')}…` : flat;
  return (
    cut
      .replace(/:\/\//g, '[:]//')
      .replace(/(\S)\.(?=\S)/g, '$1[.]')
      // 이메일 주소처럼 보일 때만 (멘션 "@이름"은 그대로)
      .replace(/(\S)@(?=[^\s@]+\[\.\])/g, '$1[at]')
  );
}

/**
 * WS-03 초대 메일 (MailProvider, 개발은 Mailpit). 일반 텍스트만 보낸다.
 * 보내기 전에 초대가 아직 대기 중이고(수락·폐기·만료 안 됨) 토큰이 지금 토큰과 같은지 확인한다
 * (그 사이 다시 초대해서 토큰이 바뀌었으면 옛 토큰 메일은 보내지 않는다).
 * 발송이 실패하면 작업이 롤백되어 다시 시도된다
 */
export function mailInvite(mail: MailProvider, webOrigin: string): JobHandler {
  return async (tx, _events, job) => {
    const p = job.payload as MailInviteJob;
    if (!p.token || !job.workspaceId) return;
    const [inv] = await tx
      .select({ id: workspaceInvites.id })
      .from(workspaceInvites)
      .where(
        and(
          eq(workspaceInvites.workspaceId, job.workspaceId),
          eq(workspaceInvites.id, p.inviteId),
          eq(workspaceInvites.tokenHash, createHash('sha256').update(p.token).digest('hex')),
          isNull(workspaceInvites.acceptedAt),
          isNull(workspaceInvites.revokedAt),
          gt(workspaceInvites.expiresAt, sql`now()`),
        ),
      );
    if (!inv) return;
    const workspace = defang(p.workspaceName, 50);
    const inviter = defang(p.inviterName, 40);
    const url = `${webOrigin.replace(/\/$/, '')}/invite/${encodeURIComponent(p.token)}`;
    const until = new Date(p.expiresAt).toISOString().slice(0, 10);
    await mail.send({
      to: p.email,
      subject: `[세아위브] ${inviter}님의 워크스페이스 초대`,
      text: [
        `${inviter}님이 세아위브 워크스페이스 "${workspace}"에 초대했습니다.`,
        '',
        `아래 링크로 참여하세요 (${until}까지 유효):`,
        url,
        '',
        '이 메일을 요청하지 않았다면 무시하셔도 됩니다. 세아위브는 메일로 비밀번호를 묻지 않습니다.',
      ].join('\n'),
    });
  };
}
