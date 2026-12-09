import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * 요청 단위 문맥 (09 §4.1). API 요청 하나가 끝날 때까지 이어지고, 그 사이 남는 모든 로그에
 * `requestId`·`userId`·`workspaceId`가 붙는다(logger mixin). 감사 로그도 여기서 requestId·ip를 읽는다
 */
export interface RequestContext {
  requestId: string;
  ip?: string;
  userId?: string;
  workspaceId?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithRequestContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function currentRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

/** 인증·워크스페이스 가드가 확인한 값을 채운다 (요청 밖이면 아무것도 하지 않는다) */
export function setRequestContext(patch: Partial<Omit<RequestContext, 'requestId'>>) {
  const ctx = storage.getStore();
  if (ctx) Object.assign(ctx, patch);
}

const REQUEST_ID = /^[A-Za-z0-9._:-]{8,64}$/;

/** 프록시가 준 X-Request-Id는 형식이 맞을 때만 이어 쓴다 (로그 주입 방지). 없으면 새로 만든다 */
export function pickRequestId(header: unknown, make: () => string): string {
  return typeof header === 'string' && REQUEST_ID.test(header) ? header : make();
}
