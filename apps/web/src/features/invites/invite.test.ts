import { describe, expect, it } from 'vitest';
import { inviteUrl, parseEmails, tooManyEmails } from './invite';

describe('WS-03 초대', () => {
  it('WS-03 쉼표·공백·줄바꿈으로 여러 이메일을 받고, 중복은 합치고 틀린 주소는 따로 알린다', () => {
    expect(parseEmails('a@sae-a.com, B@sae-a.com\nc@sae-a.com a@sae-a.com;nope')).toEqual({
      valid: ['a@sae-a.com', 'b@sae-a.com', 'c@sae-a.com'],
      invalid: ['nope'],
    });
    expect(tooManyEmails(51)).toBe(true);
    expect(tooManyEmails(50)).toBe(false);
  });
  it('WS-03 초대 URL = {origin}/invite/{token}', () => {
    expect(inviteUrl('abc', 'https://weave.sae-a.com')).toBe('https://weave.sae-a.com/invite/abc');
  });
});
