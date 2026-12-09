import { describe, expect, it } from 'vitest';
import { defang } from './mail.js';

describe('WS-03 초대 메일 사용자 입력 무력화', () => {
  it('WS-03 URL·도메인·이메일처럼 보이는 문자열이 링크로 인식되지 않게 바꾼다', () => {
    expect(defang('[보안팀] 재인증 https://evil.example/login', 50)).toBe(
      '[보안팀] 재인증 https[:]//evil[.]example/login',
    );
    expect(defang('evil.example', 50)).toBe('evil[.]example');
    expect(defang('a@b.co', 50)).toBe('a[at]b[.]co');
    // 멘션(@이름)은 그대로 둔다 (이메일 주소처럼 보일 때만 바꾼다)
    expect(defang('@박서연 확인 부탁', 50)).toBe('@박서연 확인 부탁');
    expect(defang('끝에 점.', 50)).toBe('끝에 점.');
  });

  it('WS-03 줄바꿈·제어 문자를 지우고 길이를 자른다', () => {
    expect(defang('첫 줄\r\nBcc: x', 50)).toBe('첫 줄 Bcc: x');
    expect([...defang('가'.repeat(100), 50)]).toHaveLength(50);
  });
});
