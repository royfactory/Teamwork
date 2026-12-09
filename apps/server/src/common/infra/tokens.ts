// Nest DI 토큰. 생성자 주입은 항상 @Inject(토큰 또는 클래스)로 명시한다 (Vitest는 데코레이터 메타데이터를 만들지 않는다)
export const CONFIG = Symbol('CONFIG');
export const CONNECTIONS = Symbol('CONNECTIONS');
export const DB = Symbol('DB');
export const VERSION = Symbol('VERSION');
/** @weave/providers StorageProvider (FILE-01, AUTH-06) */
export const STORAGE = Symbol('STORAGE');
/** @weave/providers PushProvider (NOTI-04, 구독 endpoint 검증) */
export const PUSH = Symbol('PUSH');
/** @weave/providers SearchProvider (SRCH-01, 04 §8.4) */
export const SEARCH = Symbol('SEARCH');
