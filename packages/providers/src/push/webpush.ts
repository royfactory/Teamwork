import { Agent } from 'node:https';
import * as webpushModule from 'web-push';
import {
  checkPushEndpoint,
  DEFAULT_PUSH_HOSTS,
  resolvePushEndpoint,
  safeLookup,
} from './endpoint.js';
import type { PushEnv, PushProvider, PushResult } from './index.js';

// CommonJS 모듈이라 실행 환경에 따라 default로 감싸져 온다
const webpush = ((webpushModule as unknown as { default?: typeof webpushModule }).default ??
  webpushModule) as typeof webpushModule;

/**
 * Web Push (RFC 8030 + VAPID). 본문은 브라우저 키로 암호화된다.
 * - endpoint는 허용 호스트·https·443만 (보낼 때도 다시 본다)
 * - 연결할 때 고른 주소가 사설 대역이면 막는다 (DNS rebinding 포함)
 * - 전체 시간 제한: 응답 없는 서버(tarpit)에도 timeoutMs 안에 failed로 끝난다
 */
export function createWebPushProvider(env: PushEnv): PushProvider {
  const allowed = env.allowedHosts ?? DEFAULT_PUSH_HOSTS;
  const timeoutMs = env.timeoutMs ?? 5_000;
  const vapidDetails = {
    subject: env.vapidSubject,
    publicKey: env.vapidPublicKey,
    privateKey: env.vapidPrivateKey,
  };
  return {
    driver: 'webpush',
    publicKey: env.vapidPublicKey,
    async validateEndpoint(endpoint) {
      const c = await resolvePushEndpoint(endpoint, allowed, env.allowPrivateAddresses);
      return c.ok ? { ok: true } : c;
    },
    async send(target, payload, opts): Promise<PushResult> {
      if (
        !checkPushEndpoint(target.endpoint, allowed, { allowAnyPort: !!env.allowPrivateAddresses })
          .ok
      )
        return 'gone';
      const agent = new Agent({
        lookup: safeLookup(!!env.allowPrivateAddresses) as never,
        keepAlive: false,
      });
      let timer: NodeJS.Timeout | undefined;
      try {
        const sending = webpush.sendNotification(target, JSON.stringify(payload), {
          vapidDetails,
          TTL: opts?.ttlSec ?? 3600,
          urgency: opts?.urgency ?? 'high',
          timeout: timeoutMs,
          agent,
        });
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(Object.assign(new Error('push timeout'), { code: 'ETIMEDOUT' })),
            timeoutMs,
          );
        });
        await Promise.race([sending, deadline]);
        return 'ok';
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        return status === 404 || status === 410 ? 'gone' : 'failed';
      } finally {
        clearTimeout(timer);
        agent.destroy(); // 막힌 연결을 끊는다
      }
    },
  };
}

/** 개발용 VAPID 키 만들기 (`node -e` 등에서 한 번) */
export const generateVapidKeys = () => webpush.generateVAPIDKeys();
