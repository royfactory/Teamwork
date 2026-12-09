import type { WebPushPayload } from '@weave/shared';
import { createMemoryPushProvider } from './memory.js';
import { createWebPushProvider } from './webpush.js';

// PushProvider (04 §9, NOTI-04). 개발: Web Push(로컬 VAPID 키), 테스트: memory

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** ok = 전달됨, gone = 구독이 없어짐(404/410, 지운다), failed = 일시 실패(실패 수를 센다) */
export type PushResult = 'ok' | 'gone' | 'failed';

export interface PushProvider {
  readonly driver: PushDriver;
  /** 브라우저 구독의 applicationServerKey (base64url) */
  readonly publicKey: string;
  /** 구독을 받기 전에: 허용 호스트·https·공인 주소인지 (SSRF 방지) */
  validateEndpoint(endpoint: string): Promise<{ ok: true } | { ok: false; reason: string }>;
  send(
    target: PushTarget,
    payload: WebPushPayload,
    opts?: { ttlSec?: number; urgency?: 'normal' | 'high' },
  ): Promise<PushResult>;
}

export type PushDriver = 'webpush' | 'memory';

export interface PushEnv {
  driver: PushDriver;
  vapidPublicKey: string;
  vapidPrivateKey: string;
  /** mailto: 또는 https: 연락처 (푸시 서비스가 남용 시 연락) */
  vapidSubject: string;
  /** 푸시 서비스 응답을 기다리는 전체 시간 (연결·TLS·응답 포함, 기본 5초) */
  timeoutMs?: number;
  /** endpoint 호스트 허용 목록 (`*.`은 하위 호스트). 기본 DEFAULT_PUSH_HOSTS */
  allowedHosts?: readonly string[];
  /** 테스트 전용: 사설·루프백 주소로 연결 허용 (로컬 푸시 서버) */
  allowPrivateAddresses?: boolean;
}

export function createPushProvider(env: PushEnv): PushProvider {
  switch (env.driver) {
    case 'webpush':
      return createWebPushProvider(env);
    case 'memory':
      return createMemoryPushProvider(env.vapidPublicKey, env.allowedHosts);
  }
}

export { createMemoryPushProvider, type MemoryPushProvider } from './memory.js';
export {
  checkPushEndpoint,
  DEFAULT_PUSH_HOSTS,
  isAllowedPushHost,
  isPrivateAddress,
  resolvePushEndpoint,
} from './endpoint.js';
