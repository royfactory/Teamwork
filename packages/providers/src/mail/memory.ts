import { assertMailMessage, type MailMessage, type MailProvider } from './index.js';

/** 테스트용: 보낸 메일을 메모리에 쌓는다 */
export interface MemoryMailProvider extends MailProvider {
  readonly sent: MailMessage[];
}

export function createMemoryMailProvider(): MemoryMailProvider {
  const sent: MailMessage[] = [];
  return {
    driver: 'memory',
    sent,
    async send(m) {
      assertMailMessage(m);
      sent.push({ ...m });
    },
    async close() {},
  };
}
