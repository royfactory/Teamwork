import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

// MSG-04 / MSG-07 / PRES-03 렌더링용 가벼운 맵(단축 이름 → 글자)을 빌드할 때 만든다.
// 한국어 이름·태그가 든 전체 데이터(600KB)는 선택기를 열 때만 불러오고, 메시지·리액션·상태는 이 맵으로 바로 그린다

const ID = 'virtual:emoji-chars';
const RESOLVED = `\0${ID}`;
const norm = (hex: string) => hex.replace(/-FE0F/g, '').toUpperCase();

export function buildEmojiChars(
  root = fileURLToPath(new URL('.', import.meta.url)),
): Record<string, string> {
  const require = createRequire(`${root.replace(/\/$/, '')}/package.json`);
  const read = (p: string) => JSON.parse(readFileSync(require.resolve(p), 'utf8'));
  const compact = read('emojibase-data/en/compact.json') as Array<{
    hexcode: string;
    unicode: string;
  }>;
  const codes = read('emojibase-data/en/shortcodes/github.json') as Record<
    string,
    string | string[]
  >;
  const byHex = new Map(compact.map((e) => [norm(e.hexcode), e.unicode]));
  const out: Record<string, string> = {};
  for (const [hex, names] of Object.entries(codes)) {
    const char = byHex.get(norm(hex));
    if (!char) continue;
    for (const n of Array.isArray(names) ? names : [names]) out[n] = char;
  }
  return out;
}

export function emojiCharsPlugin(): Plugin {
  return {
    name: 'weave-emoji-chars',
    resolveId: (id) => (id === ID ? RESOLVED : undefined),
    load: (id) =>
      id === RESOLVED ? `export default ${JSON.stringify(buildEmojiChars())};` : undefined,
  };
}
