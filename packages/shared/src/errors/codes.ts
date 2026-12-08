// API 에러 코드 (04 §6.1). 응답 형식: { error: { code, message, details? } }
// 도메인별 코드는 기능을 구현할 때 추가한다.

export const ERROR_CODES = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  /** 권한이 없을 때도 리소스 존재를 숨기기 위해 404를 쓴다 (ADM-03) */
  NOT_FOUND: 404,
  /** 로그인 실패 — 이메일·비밀번호 중 무엇이 틀렸는지 구분하지 않는다 (AUTH-02) */
  INVALID_CREDENTIALS: 401,
  /** 연속 실패로 잠김 (AUTH-02) */
  ACCOUNT_LOCKED: 423,
  FORBIDDEN: 403,
  CONFLICT: 409,
  SLUG_TAKEN: 409,
  CHANNEL_NAME_TAKEN: 409,
  CHANNEL_NAME_INVALID: 400,
  CHANNEL_ARCHIVED: 409,
  /** #general은 보관·나가기·삭제할 수 없다 (WS-01) */
  GENERAL_CHANNEL_PROTECTED: 409,
  /** MSG-07 메시지 하나에 이모지 종류 50개까지 */
  REACTION_LIMIT_REACHED: 409,
  /** THR-01 답글에는 다시 스레드를 달 수 없다 (1단계만) */
  THREAD_NESTING_NOT_ALLOWED: 400,
  /** WS-03 만료·폐기·사용 횟수 초과된 초대. 없는 토큰은 NOT_FOUND */
  INVITE_INVALID: 410,
  /** WS-03 이메일 초대를 다른 계정으로 수락하려 함 */
  INVITE_EMAIL_MISMATCH: 403,
  /** WS-03 사내 전용: 허용한 이메일 도메인이 아닌 주소로는 초대할 수 없다 (details.emails) */
  INVITE_EMAIL_DOMAIN_NOT_ALLOWED: 400,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;
