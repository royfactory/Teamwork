import { describe, expect, it } from 'vitest';
import { emojiChar, loadEmoji, searchEmoji, searchEmojiNames } from './emoji';

describe('MSG-04 이모지 데이터', () => {
  it('MSG-04 렌더링용 맵: 전체 데이터를 불러오지 않아도 단축 이름을 글자로 바꾼다', () => {
    expect(emojiChar('thumbsup')).toBe('👍');
    expect(emojiChar('+1')).toBe('👍');
    expect(emojiChar('white_check_mark')).toBe('✅');
    expect(emojiChar('no_such_emoji')).toBeUndefined();
    // 데이터를 받기 전 `:` 자동완성은 단축 이름으로
    expect(searchEmojiNames('smi')[0]!.name.startsWith('smi')).toBe(true);
  });

  it('MSG-04 GitHub 단축 이름으로 찾고(계약 프리셋 포함), 앞부분 일치를 먼저 보여준다', async () => {
    const d = await loadEmoji();
    for (const n of [
      'date',
      'bus',
      'face_with_thermometer',
      'palm_tree',
      'house',
      'thumbsup',
      '+1',
      'heart',
      'smile',
    ])
      expect(d.byName.get(n), n).toBeDefined();
    expect(emojiChar('smile')).toBe('😄');
    const hits = searchEmoji(d, 'smi');
    expect(hits[0]!.name.startsWith('smi')).toBe(true);
    expect(searchEmoji(d, '웃는').length).toBeGreaterThan(0); // 한국어 이름·태그
    expect(d.groups.length).toBeGreaterThan(5);
  });
});
