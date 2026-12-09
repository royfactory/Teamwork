// SearchProvider 공통 오류 (구현체가 던지고 서버가 DomainError로 바꾼다)

/** 한 번의 검색이 제한 시간(기본 3초)을 넘겼다 → 더 구체적인 검색어를 안내한다 */
export class SearchTimeoutError extends Error {
  constructor() {
    super('search timed out');
    this.name = 'SearchTimeoutError';
  }
}

/** 커서가 이 구현체가 만든 값이 아니다 */
export class SearchCursorError extends Error {
  constructor() {
    super('invalid search cursor');
    this.name = 'SearchCursorError';
  }
}
