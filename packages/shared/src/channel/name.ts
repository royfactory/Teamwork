import { LIMITS } from '../constants/limits.js';

// CH-01 채널 이름 규칙: 1~80자, 한글·영소문자·숫자·'-'·'_'만 허용, 공백은 '-'로 바꾼다.
// 영문 대문자는 소문자로 바꾼다. 그 밖의 문자는 조용히 지우지 않고 오류로 돌려준다.
const ALLOWED = /^[가-힣ㄱ-ㅎㅏ-ㅣa-z0-9_-]+$/u;

export type ChannelNameResult =
  { ok: true; name: string } | { ok: false; reason: 'EMPTY' | 'TOO_LONG' | 'INVALID_CHARACTERS' };

export function normalizeChannelName(input: string): ChannelNameResult {
  const name = input.normalize('NFC').trim().toLowerCase().replace(/\s+/g, '-');
  if (name.length === 0) return { ok: false, reason: 'EMPTY' };
  if ([...name].length > LIMITS.channelNameMaxLength) return { ok: false, reason: 'TOO_LONG' };
  if (!ALLOWED.test(name)) return { ok: false, reason: 'INVALID_CHARACTERS' };
  return { ok: true, name };
}
