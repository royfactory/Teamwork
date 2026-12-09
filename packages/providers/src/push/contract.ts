import { describe, expect, it } from 'vitest';
import type { WebPushPayload } from '@weave/shared';
import type { PushProvider, PushTarget } from './index.js';

export const samplePayload: WebPushPayload = {
  v: 1,
  wid: '0193a1b2-0000-7000-8000-000000000001',
  channelId: '0193a1b2-0000-7000-8000-000000000002',
  messageId: '0193a1b2-0000-7000-8000-000000000003',
  threadRootId: null,
  kind: 'dm',
  senderId: '0193a1b2-0000-7000-8000-000000000004',
  title: '김지은',
  body: '확인 부탁드립니다',
  sound: true,
  tag: 'm:3',
  createdAt: '2026-12-08T00:00:00.000Z',
};

/** PushProvider 계약: 정상 전달은 ok, 구독이 사라졌으면 gone */
export function pushProviderContract(
  name: string,
  setup: () => Promise<{ provider: PushProvider; okTarget: PushTarget; goneTarget: PushTarget }>,
) {
  describe(`PushProvider 계약: ${name}`, () => {
    it('NOTI-04 구독에 보내면 ok, 구독이 사라졌으면(404/410) gone', async () => {
      const { provider, okTarget, goneTarget } = await setup();
      expect(provider.publicKey.length).toBeGreaterThan(40);
      expect(await provider.send(okTarget, samplePayload)).toBe('ok');
      expect(await provider.send(goneTarget, samplePayload)).toBe('gone');
    });
  });
}
