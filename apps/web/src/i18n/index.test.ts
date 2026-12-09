import { describe, expect, it } from 'vitest';
import { errorText } from './index';

describe('UX-01 오류 문구', () => {
  it('알려진 코드는 번역 문구, 모르는 코드는 일반 문구 + 코드. 서버 원문은 보여주지 않는다', () => {
    expect(errorText({ code: 'RATE_LIMITED', message: 'too many' })).toBe(
      '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
    );
    const unknown = errorText({ code: 'CONFLICT', message: '이미 비공개 채널입니다 (internal)' });
    expect(unknown).toContain('CONFLICT');
    expect(unknown).not.toContain('internal');
    expect(errorText(new Error('boom'))).toBe('문제가 생겼습니다. 다시 시도해 주세요.');
  });
});

describe('CH-06 UX-07 이유가 있는 오류 문구', () => {
  it('CONVERSATION_READ_ONLY는 details.reason에 따라 문구가 다르다', () => {
    expect(errorText({ code: 'CONVERSATION_READ_ONLY', details: { reason: 'peer_left' } })).toBe(
      '워크스페이스를 나간 멤버와의 대화는 읽기 전용입니다.',
    );
    expect(
      errorText({ code: 'CONVERSATION_READ_ONLY', details: { reason: 'peer_deactivated' } }),
    ).toBe('비활성화된 멤버와의 대화는 읽기 전용입니다.');
  });
});
