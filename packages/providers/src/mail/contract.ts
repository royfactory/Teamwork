import { describe, expect, it } from 'vitest';
import type { MailMessage, MailProvider } from './index.js';

/**
 * MailProvider 계약 테스트. 구현체마다 같은 시나리오를 돌린다.
 * inbox: 그 구현체로 보낸 메일을 받은 쪽에서 읽어 오는 함수
 */
export function mailProviderContract(
  name: string,
  setup: () => Promise<{ provider: MailProvider; inbox: () => Promise<MailMessage[]> }>,
) {
  describe(`MailProvider 계약: ${name}`, () => {
    it('WS-03 보낸 메일이 받는 사람에게 제목·본문 그대로 도착한다', async () => {
      const { provider, inbox } = await setup();
      await provider.send({
        to: 'new-member@sae-a.test',
        subject: '세아위브 초대',
        text: '아래 링크로 참여하세요\nhttps://weave.example/invite/abc',
      });
      const got = (await inbox()).find((m) => m.to === 'new-member@sae-a.test');
      expect(got?.subject).toBe('세아위브 초대');
      expect(got?.text).toContain('https://weave.example/invite/abc');
      await provider.close();
    });

    it('WS-03 제목이나 주소에 줄바꿈이 있으면(헤더 주입) 보내지 않는다', async () => {
      const { provider, inbox } = await setup();
      await expect(
        provider.send({ to: 'a@sae-a.test', subject: '제목\r\nBcc: evil@x.test', text: 'x' }),
      ).rejects.toThrow();
      await expect(
        provider.send({ to: 'a@sae-a.test\r\nBcc: evil@x.test', subject: 's', text: 'x' }),
      ).rejects.toThrow();
      expect((await inbox()).some((m) => m.text === 'x')).toBe(false);
      await provider.close();
    });
  });
}
