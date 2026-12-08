import { useEffect, useState, type ReactNode } from 'react';
import type { HNode } from './highlight.js';
import type { ContentLabels } from './MessageContent.js';

// highlight.js 토큰 클래스 → 시맨틱 토큰 클래스 (06 §5.3 "구문 강조 테마는 토큰 기반").
// 목록에 없는 클래스는 버린다(화이트리스트). 색은 packages/config tokens의 --code-* 만 쓴다.
const TOKEN_CLASS: Record<string, string> = {
  'hljs-keyword': 'text-code-keyword',
  'hljs-selector-tag': 'text-code-keyword',
  'hljs-tag': 'text-code-keyword',
  'hljs-name': 'text-code-keyword',
  'hljs-doctag': 'text-code-keyword',
  'hljs-meta-keyword': 'text-code-keyword',
  'hljs-string': 'text-code-string',
  'hljs-regexp': 'text-code-string',
  'hljs-addition': 'text-code-string',
  'hljs-template-tag': 'text-code-string',
  'hljs-number': 'text-code-number',
  'hljs-literal': 'text-code-number',
  'hljs-symbol': 'text-code-number',
  'hljs-bullet': 'text-code-number',
  'hljs-deletion': 'text-code-number',
  'hljs-variable': 'text-code-number',
  'hljs-template-variable': 'text-code-number',
  'hljs-title': 'text-code-function',
  'hljs-section': 'text-code-function',
  'hljs-selector-id': 'text-code-function',
  'hljs-selector-class': 'text-code-function',
  'hljs-type': 'text-code-type',
  'hljs-built_in': 'text-code-type',
  'hljs-attr': 'text-code-type',
  'hljs-attribute': 'text-code-type',
  'hljs-property': 'text-code-type',
  'hljs-params': 'text-code-type',
  'hljs-comment': 'text-code-comment italic',
  'hljs-quote': 'text-code-comment italic',
  'hljs-meta': 'text-code-comment',
};

function tokenClass(className: unknown): string | undefined {
  if (!Array.isArray(className)) return undefined;
  for (const c of className) if (typeof c === 'string' && TOKEN_CLASS[c]) return TOKEN_CLASS[c];
  return undefined;
}

/** hast → React 노드. 텍스트는 React가 이스케이프한다 */
export function hastToReact(nodes: HNode[] | undefined): ReactNode[] {
  return (nodes ?? []).map((n, i) => {
    if (n.type === 'text') return (n as { value: string }).value;
    if (n.type === 'element') {
      const el = n as Extract<HNode, { type: 'element' }>;
      return (
        <span key={i} className={tokenClass(el.properties?.className)}>
          {hastToReact(el.children)}
        </span>
      );
    }
    return null;
  });
}

/**
 * 06 §5.3 코드블록: bg.subtle, radius-lg, 패딩 12, 가로 스크롤, 우상단 복사 버튼.
 * 가로 스크롤을 키보드로도 할 수 있게 pre에 포커스를 주고 영역 이름을 단다. 언어가 있으면 구문 강조를 나중에 입힌다
 */
export function CodeBlock({
  code,
  language,
  labels,
}: {
  code: string;
  language?: string | null;
  labels: ContentLabels;
}) {
  const [tokens, setTokens] = useState<HNode[] | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setTokens(null);
    if (!language) return;
    let alive = true;
    import('./highlight.js')
      .then((m) => alive && setTokens(m.highlight(code, language)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [code, language]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(t);
  }, [copied]);
  const name = language ? `${labels.code} (${language})` : labels.code;
  return (
    <div className="group/code relative my-1">
      <pre
        tabIndex={0}
        role="region"
        aria-label={name}
        className="overflow-x-auto rounded-lg border border-line bg-subtle p-3 pr-16 font-mono text-[13px] leading-[1.5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        data-language={language ?? undefined}
      >
        <code>{tokens ? hastToReact(tokens) : code}</code>
      </pre>
      <button
        type="button"
        onClick={() =>
          void navigator.clipboard
            ?.writeText(code)
            .then(() => setCopied(true))
            .catch(() => {})
        }
        className="absolute top-2 right-2 rounded-md border border-line bg-canvas px-2 py-0.5 font-sans text-xs text-fg-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <span aria-live="polite">{copied ? labels.copied : labels.copy}</span>
      </button>
    </div>
  );
}
