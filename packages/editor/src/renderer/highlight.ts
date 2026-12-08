import { common, createLowlight } from 'lowlight';

// MSG-02 코드블록 구문 강조. 이 모듈은 CodeBlock이 동적 import로만 불러온다(별도 청크).
// 결과는 hast 트리(데이터)다. HTML 문자열로 바꾸지 않는다.

const lowlight = createLowlight(common);

export type HNode =
  | { type: 'text'; value: string }
  | { type: 'element'; properties?: { className?: unknown }; children: HNode[] }
  | { type: string; children?: HNode[] };

/** 등록된 언어(별칭 포함, 예: ts, js, sh)면 hast 노드 목록, 아니면 null */
export function highlight(code: string, language: string): HNode[] | null {
  const lang = language.trim().toLowerCase();
  if (!lang || !lowlight.registered(lang)) return null;
  try {
    return lowlight.highlight(lang, code).children as HNode[];
  } catch {
    return null;
  }
}
