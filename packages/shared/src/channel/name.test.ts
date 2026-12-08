import { describe, expect, it } from 'vitest';
import { normalizeChannelName } from './name.js';

describe('CH-01 채널 이름 규칙', () => {
  it('CH-01 공백은 -로 바꾸고 앞뒤 공백은 지운다', () => {
    expect(normalizeChannelName('  배포 공지  ')).toEqual({ ok: true, name: '배포-공지' });
  });

  it('CH-01 한글·영소문자·숫자·-·_ 를 허용한다', () => {
    expect(normalizeChannelName('dev_팀-2026')).toEqual({ ok: true, name: 'dev_팀-2026' });
  });

  it('CH-01 영문 대문자는 소문자로 바꾼다', () => {
    expect(normalizeChannelName('Weave-QA')).toEqual({ ok: true, name: 'weave-qa' });
  });

  it('CH-01 허용하지 않는 문자는 지우지 않고 오류로 돌려준다', () => {
    expect(normalizeChannelName('공지!')).toEqual({ ok: false, reason: 'INVALID_CHARACTERS' });
    expect(normalizeChannelName('a.b')).toEqual({ ok: false, reason: 'INVALID_CHARACTERS' });
  });

  it('CH-01 빈 이름은 거절한다', () => {
    expect(normalizeChannelName('   ')).toEqual({ ok: false, reason: 'EMPTY' });
  });

  it('CH-01 80자까지 허용하고 81자는 거절한다 (한글도 글자 수로 센다)', () => {
    expect(normalizeChannelName('가'.repeat(80)).ok).toBe(true);
    expect(normalizeChannelName('가'.repeat(81))).toEqual({ ok: false, reason: 'TOO_LONG' });
  });

  it('CH-01 자모가 분리된 입력(NFD)도 완성형으로 합쳐서 검사한다', () => {
    expect(normalizeChannelName('공지'.normalize('NFD'))).toEqual({ ok: true, name: '공지' });
  });
});
