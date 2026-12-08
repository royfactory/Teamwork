import { createMemoryMailProvider } from './memory.js';
import { createSmtpMailProvider } from './smtp.js';

// MailProvider (04 §9, 02 §5). 개발: SMTP → Mailpit, 테스트: memory, 운영: SMTP 또는 SES (추후)

export interface MailMessage {
  to: string;
  subject: string;
  /** 일반 텍스트 본문 (필수). HTML 메일은 쓰지 않는다: 사용자 입력이 섞여도 주입 위험이 없게 */
  text: string;
}

export interface MailProvider {
  readonly driver: MailDriver;
  send(message: MailMessage): Promise<void>;
  close(): Promise<void>;
}

export type MailDriver = 'smtp' | 'memory';

export interface MailEnv {
  driver: MailDriver;
  /** smtp://host:port (smtps:// 이면 TLS). 인증 정보는 URL에 넣는다(환경변수로만) */
  smtpUrl?: string | undefined;
  from: string;
}

export function createMailProvider(env: MailEnv): MailProvider {
  switch (env.driver) {
    case 'smtp':
      if (!env.smtpUrl) throw new Error('WEAVE_SMTP_URL이 필요합니다 (WEAVE_MAIL_DRIVER=smtp)');
      return createSmtpMailProvider({ url: env.smtpUrl, from: env.from });
    case 'memory':
      return createMemoryMailProvider();
  }
}

/** 헤더 주입 방지: 제목·주소에 줄바꿈을 허용하지 않는다 */
export function assertMailMessage(m: MailMessage): void {
  if (/[\r\n]/.test(m.to) || /[\r\n]/.test(m.subject))
    throw new Error('메일 주소·제목에는 줄바꿈을 넣을 수 없습니다');
  if (!/^[^\s@]+@[^\s@]+$/.test(m.to)) throw new Error('메일 주소가 올바르지 않습니다');
}

export { createMemoryMailProvider, type MemoryMailProvider } from './memory.js';
