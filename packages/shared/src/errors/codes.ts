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
  /** CH-06 상대가 비활성화됐거나 나간 1:1 DM에 쓰기 (대화방은 보이므로 403). details.reason = ConversationReadOnlyReason */
  CONVERSATION_READ_ONLY: 403,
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
  /** FILE-01 파일 하나가 워크스페이스 한도(기본 100MB)를 넘음. details.maxBytes */
  FILE_TOO_LARGE: 413,
  /** FILE-01/06 받지 않는 형식 (아바타는 JPG/PNG/GIF/WebP만) */
  FILE_TYPE_NOT_ALLOWED: 415,
  /** FILE-01 complete를 불렀는데 스토리지에 객체가 없거나 크기가 다름 */
  FILE_UPLOAD_INCOMPLETE: 409,
  /** FILE-01 메시지에 붙일 수 없는 파일 (업로드 완료 전, 처리 실패, 다른 사람 것, 이미 다른 메시지에 붙음). details.fileIds */
  FILE_NOT_ATTACHABLE: 409,
  /** FILE-05 본문이 없는 메시지의 마지막 첨부는 따로 지울 수 없다 (메시지를 지운다) */
  FILE_LAST_ATTACHMENT: 409,
  /** NOTI-04 Web Push 구독 정보가 올바르지 않음 (https 엔드포인트·키) */
  PUSH_SUBSCRIPTION_INVALID: 400,
  /** WS-06 소유자는 소유권을 이전한 뒤에만 나갈 수 있다 */
  OWNER_MUST_TRANSFER: 409,
  /** ADM-01 소유권 이전 전 비밀번호 재확인 실패. 401이 아니다(로그인 세션은 그대로) */
  PASSWORD_CONFIRMATION_FAILED: 403,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;
