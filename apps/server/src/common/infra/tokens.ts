// Nest DI 토큰. 생성자 주입은 항상 @Inject(토큰 또는 클래스)로 명시한다 (Vitest는 데코레이터 메타데이터를 만들지 않는다)
export const CONFIG = Symbol('CONFIG');
export const CONNECTIONS = Symbol('CONNECTIONS');
export const DB = Symbol('DB');
export const VERSION = Symbol('VERSION');
