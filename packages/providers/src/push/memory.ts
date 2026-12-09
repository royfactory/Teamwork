import type { WebPushPayload } from '@weave/shared';
import { checkPushEndpoint, DEFAULT_PUSH_HOSTS } from './endpoint.js';
import type { PushProvider, PushResult, PushTarget } from './index.js';

/** 테스트용: 보낸 푸시를 쌓는다. gone으로 둘 endpoint를 정할 수 있다. 연결하지 않으므로 DNS는 보지 않는다 */
export interface MemoryPushProvider extends PushProvider {
  readonly sent: Array<{ target: PushTarget; payload: WebPushPayload }>;
  readonly goneEndpoints: Set<string>;
}

export function createMemoryPushProvider(
  publicKey: string,
  allowedHosts: readonly string[] = DEFAULT_PUSH_HOSTS,
): MemoryPushProvider {
  const sent: MemoryPushProvider['sent'] = [];
  const goneEndpoints = new Set<string>();
  return {
    driver: 'memory',
    publicKey,
    sent,
    goneEndpoints,
    async validateEndpoint(endpoint) {
      const c = checkPushEndpoint(endpoint, allowedHosts);
      return c.ok ? { ok: true } : c;
    },
    async send(target, payload): Promise<PushResult> {
      if (!checkPushEndpoint(target.endpoint, allowedHosts).ok) return 'gone';
      if (goneEndpoints.has(target.endpoint)) return 'gone';
      sent.push({ target, payload });
      return 'ok';
    },
  };
}
