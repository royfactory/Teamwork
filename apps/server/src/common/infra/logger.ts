import { pino } from 'pino';
import type { ServerRole } from '@weave/shared';

// 메시지 본문, 토큰, 비밀번호는 로그에 남기지 않는다 (apps/server/CLAUDE.md)
export function createLogger(role: ServerRole, level: string) {
  return pino({
    level,
    base: { role },
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.token'],
      censor: '[redacted]',
    },
  });
}
export type Logger = ReturnType<typeof createLogger>;

/**
 * 요청 로그의 URL에서 비밀 값을 지운다. 초대 토큰은 경로에 들어가고(04 §6.2 `/invites/{token}`),
 * WebSocket 티켓은 쿼리에 들어간다(`?ticket=`)
 */
export function redactUrl(url: string): string {
  return url
    .replace(/(\/invites\/)[^/?#]+/g, '$1[redacted]')
    .replace(/([?&](?:ticket|token)=)[^&#]*/gi, '$1[redacted]');
}
