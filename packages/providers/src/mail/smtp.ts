import nodemailer from 'nodemailer';
import { assertMailMessage, type MailProvider } from './index.js';

export const SMTP_TIMEOUT_MS = 10_000;

/** SMTP (개발: Mailpit). 벤더 타입은 밖으로 드러내지 않는다 */
export function createSmtpMailProvider(o: { url: string; from: string }): MailProvider {
  const u = new URL(o.url);
  // 응답 없는 SMTP 서버에 Worker가 오래 묶이지 않도록 짧게 끊는다 (실패하면 작업이 다시 시도된다)
  const transport = nodemailer.createTransport({
    host: u.hostname,
    port: Number(u.port || (u.protocol === 'smtps:' ? 465 : 25)),
    secure: u.protocol === 'smtps:',
    ...(u.username
      ? { auth: { user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) } }
      : {}),
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
  });
  return {
    driver: 'smtp',
    async send(m) {
      assertMailMessage(m);
      await transport.sendMail({ from: o.from, to: m.to, subject: m.subject, text: m.text });
    },
    async close() {
      transport.close();
    },
  };
}
