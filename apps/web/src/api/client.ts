import { SessionResponse, type ErrorResponse } from '@weave/shared';
import { apiPath } from '../lib/basePath';

// API 클라이언트: Access 토큰은 메모리에만 둔다(XSS로 훔쳐갈 저장소에 두지 않음). Refresh는 HttpOnly 쿠키.
// 401이면 한 번만 토큰을 갱신하고 다시 시도한다. 갱신 요청은 동시에 하나만 보낸다.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
  /** 서버에 닿지 못함 (오프라인 등) */
  get isNetwork() {
    return this.status === 0;
  }
}

let accessToken: string | null = null;
let refreshing: Promise<SessionResponse | null> | null = null;
const listeners = new Set<(s: SessionResponse | null) => void>();

/** 세션이 새로 생기거나(로그인·갱신) 사라질 때(만료·로그아웃) 알린다 */
export function onSession(fn: (s: SessionResponse | null) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function setSession(s: SessionResponse | null) {
  accessToken = s?.accessToken ?? null;
  listeners.forEach((l) => l(s));
}

export async function refreshSession(): Promise<SessionResponse | null> {
  refreshing ??= (async () => {
    try {
      const res = await fetch(apiPath('/auth/refresh'), {
        method: 'POST',
        credentials: 'same-origin',
      });
      if (!res.ok) return null;
      return SessionResponse.parse(await res.json());
    } catch {
      return null;
    }
  })().finally(() => {
    refreshing = null;
  });
  const s = await refreshing;
  setSession(s);
  return s;
}

async function toError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as ErrorResponse;
    return new ApiError(res.status, body.error.code, body.error.message, body.error.details);
  } catch {
    return new ApiError(res.status, 'INTERNAL', res.statusText);
  }
}

export async function api<T>(
  method: string,
  path: string,
  body?: unknown,
  retried = false,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(apiPath(path), {
      method,
      credentials: 'same-origin',
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'network error');
  }
  if (res.status === 401 && !retried && !path.startsWith('/auth/')) {
    const s = await refreshSession();
    if (s) return api<T>(method, path, body, true);
  }
  if (!res.ok) throw await toError(res);
  return (res.status === 204 ? undefined : await res.json()) as T;
}
