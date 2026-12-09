import { pino, stdSerializers, type DestinationStream } from 'pino';
import type { ServerRole } from '@weave/shared';
import { currentRequestContext } from './request-context.js';

/**
 * 로그 위생 (apps/server CLAUDE.md, 09 §4.2): 토큰, 비밀번호, 메시지 본문, 서명(presigned) URL은 남기지 않는다.
 * - 키 이름으로 가린다: 아래 SECRET_KEYS (대소문자·`_`·`-` 무시, 깊이 상관없이)
 * - 값으로 가린다: 서명 URL 쿼리(`X-Amz-*` 등), `Bearer …`, 쿼리의 ticket/token
 * 로그를 남기는 쪽에서 조심하는 것이 먼저이고, 이것은 놓쳤을 때의 안전망이다
 */
export const REDACTED = '[redacted]';

const SECRET_KEYS = new Set(
  [
    'password',
    'currentPassword',
    'newPassword',
    'token',
    'accessToken',
    'refreshToken',
    'idToken',
    'ticket',
    'secret',
    'clientSecret',
    'authorization',
    'cookie',
    'setCookie',
    'apiKey',
    'privateKey',
    'secretKey',
    'accessKey',
    // 메시지 본문 (MessageDto, 요청 본문, 임시 저장)
    'contentJson',
    'contentText',
    'content',
    'body',
    'text',
    'draft',
    // 서명 URL을 담는 필드 (일반 url 문자열은 scrubString이 서명 쿼리만 지운다)
    'uploadUrl',
    'downloadUrl',
    'signedUrl',
    'headers',
    'payload',
  ].map((k) => normKey(k)),
);

function normKey(k: string) {
  return k.toLowerCase().replace(/[-_]/g, '');
}

/** 문자열 안의 비밀 값을 지운다 (에러 메시지·URL에 섞여 들어온 것) */
export function scrubString(s: string): string {
  return (
    s
      // 서명 URL: 쿼리 전체를 지운다 (X-Amz-Signature, X-Amz-Credential, Signature=, sig= …)
      .replace(
        /(https?:\/\/[^\s"'?#]+)\?[^\s"'#]*(?:x-amz-|signature=|sig=|expires=|token=)[^\s"'#]*/gi,
        `$1?${REDACTED}`,
      )
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/g, `Bearer ${REDACTED}`)
      .replace(/([?&](?:ticket|token)=)[^&#\s"']*/gi, `$1${REDACTED}`)
      .replace(/(\/invites\/)[^/?#\s"']+/g, `$1${REDACTED}`)
  );
}

/** 로그 객체를 깊이 따라가며 비밀 키는 가리고 문자열은 scrubString한다 (원본은 바꾸지 않는다) */
export function scrubLogObject(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return scrubString(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth > 8 || seen.has(value)) return '[truncated]';
  seen.add(value);
  if (value instanceof Error) return scrubLogObject(stdSerializers.err(value), depth + 1, seen);
  if (value instanceof Date || Buffer.isBuffer(value)) return value;
  if (Array.isArray(value)) return value.map((v) => scrubLogObject(v, depth + 1, seen));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SECRET_KEYS.has(normKey(k)) ? REDACTED : scrubLogObject(v, depth + 1, seen);
  }
  return out;
}

/**
 * JSON 구조화 로그. 요청 안에서 남긴 로그에는 requestId·userId·workspaceId가 자동으로 붙는다 (request-context).
 * 레벨은 WEAVE_LOG_LEVEL
 */
export function createLogger(role: ServerRole, level: string, destination?: DestinationStream) {
  return pino(
    {
      level,
      base: { role },
      messageKey: 'msg',
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: {
        level: (label) => ({ level: label }),
        log: (obj) => scrubLogObject(obj) as Record<string, unknown>,
      },
      mixin() {
        const ctx = currentRequestContext();
        if (!ctx) return {};
        return {
          requestId: ctx.requestId,
          ...(ctx.userId ? { userId: ctx.userId } : {}),
          ...(ctx.workspaceId ? { workspaceId: ctx.workspaceId } : {}),
        };
      },
      // formatters.log가 키 이름으로 가리지만, 헤더는 경로로도 한 번 더 막는다
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
          '*.password',
          '*.token',
        ],
        censor: REDACTED,
      },
    },
    destination,
  );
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
