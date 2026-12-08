import { describe, expect, it } from 'vitest';
import { avatarColor, initials } from './Avatar.js';

describe('Avatar', () => {
  it('한글 이름은 이름 두 글자, 영문은 첫 글자 대문자', () => {
    expect(initials('김지은')).toBe('지은');
    expect(initials('남궁 리아')).toBe('리아');
    expect(initials('alice')).toBe('A');
    expect(initials('  ')).toBe('?');
  });
  it('같은 사용자는 항상 같은 색', () => {
    expect(avatarColor('u-1')).toBe(avatarColor('u-1'));
  });
});
