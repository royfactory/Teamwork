import { DrizzleQueryError } from 'drizzle-orm';

/**
 * 로그에 남길 에러 정보. Drizzle 쿼리 오류는 message에 SQL과 params(메시지 본문, 이메일 등)가 들어 있으므로
 * 이름과 원인(pg 오류)의 code/message만 남긴다 (apps/server CLAUDE.md 로그 규칙)
 */
export function loggableError(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) return { type: typeof err };
  if (err instanceof DrizzleQueryError || 'params' in err) {
    const cause = err.cause as { code?: unknown; message?: unknown } | undefined;
    return {
      type: 'DrizzleQueryError',
      cause: cause
        ? {
            code: typeof cause.code === 'string' ? cause.code : undefined,
            message: typeof cause.message === 'string' ? cause.message : undefined,
          }
        : undefined,
    };
  }
  return { type: err.name, message: err.message, stack: err.stack };
}
