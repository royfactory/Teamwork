import { ERROR_CODES, type ErrorCode } from '@weave/shared';

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  VALIDATION_FAILED: '요청 값이 올바르지 않습니다',
  UNAUTHENTICATED: '로그인이 필요합니다',
  INVALID_CREDENTIALS: '이메일 또는 비밀번호가 올바르지 않습니다',
  ACCOUNT_LOCKED: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요',
  NOT_FOUND: '찾을 수 없습니다',
  FORBIDDEN: '권한이 없습니다',
  RATE_LIMITED: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요',
  SLUG_TAKEN: '이미 사용 중인 주소입니다',
  CHANNEL_NAME_TAKEN: '이미 있는 채널 이름입니다',
  CHANNEL_NAME_INVALID: '채널 이름은 한글·영소문자·숫자·-·_ 1~80자로 써 주세요',
  CHANNEL_ARCHIVED: '보관된 채널입니다',
  GENERAL_CHANNEL_PROTECTED: '#general 채널은 보관하거나 나갈 수 없습니다',
};

/** 도메인 오류. 필터가 { error: { code, message, details } }로 바꾼다 (04 §6.1) */
export class DomainError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message?: string,
    readonly details?: Record<string, unknown>,
    readonly headers?: Record<string, string>,
  ) {
    super(message ?? MESSAGES[code] ?? code);
    this.status = ERROR_CODES[code];
  }
}

/** 권한이 없을 때도 리소스가 있는지 숨긴다 (ADM-03) */
export const notFound = () => new DomainError('NOT_FOUND');
