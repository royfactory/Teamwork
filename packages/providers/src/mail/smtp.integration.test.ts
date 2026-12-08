import { afterAll, beforeAll } from 'vitest';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { mailProviderContract } from './contract.js';
import { createSmtpMailProvider } from './smtp.js';

// infra/docker-compose.yml과 같은 Mailpit 이미지로 SMTP 구현체를 검증한다
let mailpit: StartedTestContainer;
let api: string;
beforeAll(async () => {
  mailpit = await new GenericContainer('axllent/mailpit:v1.34.1')
    .withExposedPorts(1025, 8025)
    .withWaitStrategy(Wait.forHttp('/api/v1/messages', 8025))
    .start();
  api = `http://${mailpit.getHost()}:${mailpit.getMappedPort(8025)}/api/v1`;
});
afterAll(async () => mailpit?.stop());

interface MailpitSummary {
  ID: string;
  To: Array<{ Address: string }>;
  Subject: string;
}

mailProviderContract('smtp (Mailpit)', async () => ({
  provider: createSmtpMailProvider({
    url: `smtp://${mailpit.getHost()}:${mailpit.getMappedPort(1025)}`,
    from: '세아위브 <no-reply@sae-a.test>',
  }),
  inbox: async () => {
    const list = (await (await fetch(`${api}/messages`)).json()) as { messages: MailpitSummary[] };
    return Promise.all(
      list.messages.map(async (m) => {
        const full = (await (await fetch(`${api}/message/${m.ID}`)).json()) as { Text: string };
        return { to: m.To[0]?.Address ?? '', subject: m.Subject, text: full.Text.trim() };
      }),
    );
  },
}));
