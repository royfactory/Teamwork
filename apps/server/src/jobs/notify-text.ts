import type { NotificationKind } from '@weave/shared';

// NOTI-04 서비스 워커가 그대로 띄우는 일반 문구 (미리보기를 숨겼거나 본문이 없을 때). 받는 사람 로케일로 만든다

const TEXT: Record<'ko' | 'en', Record<NotificationKind, string>> = {
  ko: {
    dm: '새 메시지를 보냈습니다',
    mention: '회원님을 멘션했습니다',
    channel_mention: '채널 전체에 알림을 보냈습니다',
    keyword: '알림 키워드가 들어간 메시지가 있습니다',
    thread_reply: '스레드에 답글을 남겼습니다',
    message: '새 메시지가 있습니다',
  },
  en: {
    dm: 'sent you a message',
    mention: 'mentioned you',
    channel_mention: 'notified the channel',
    keyword: 'posted a message with your keyword',
    thread_reply: 'replied in a thread',
    message: 'New message',
  },
};

/** locale은 users.locale. null(UX-07 브라우저 따르기)이면 서버는 브라우저 언어를 모르므로 기본 한국어 */
export function genericNotificationText(kind: NotificationKind, locale: string | null): string {
  const lang = locale?.toLowerCase().startsWith('en') ? 'en' : 'ko';
  return TEXT[lang][kind];
}
