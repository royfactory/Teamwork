import type { Doc, DocNode, Mark } from '@weave/shared';
import { Fragment, type ReactNode } from 'react';
import { CodeBlock } from './CodeBlock.js';

// 메시지 본문을 그리는 유일한 렌더러 (MSG-02, packages/editor/CLAUDE.md)
// - 허용된 노드·마크만 출력하고(화이트리스트), 모르는 노드는 텍스트만 꺼내 보여준다
// - HTML 문자열을 만들지 않는다. React가 텍스트를 이스케이프한다
// - 링크는 http/https/mailto만, 새 탭 + noopener noreferrer

const SAFE_URL = /^(https?:|mailto:)/i;

function renderMarks(text: string, marks: Mark[] | undefined, key: number): ReactNode {
  let node: ReactNode = text;
  for (const m of marks ?? []) {
    switch (m.type) {
      case 'bold':
        node = <strong className="font-bold">{node}</strong>;
        break;
      case 'italic':
        node = <em>{node}</em>;
        break;
      case 'strike':
        node = <s>{node}</s>;
        break;
      case 'code':
        node = (
          <code className="rounded-sm border border-line bg-subtle px-1 font-mono text-[13px]">
            {node}
          </code>
        );
        break;
      case 'link':
        if (SAFE_URL.test(m.attrs.href)) {
          node = (
            <a
              href={m.attrs.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-fg-link underline underline-offset-2 hover:decoration-2"
            >
              {node}
            </a>
          );
        }
        break;
    }
  }
  return <Fragment key={key}>{node}</Fragment>;
}

function textOf(n: unknown): string {
  const x = n as { text?: unknown; content?: unknown[] };
  if (typeof x?.text === 'string') return x.text;
  return Array.isArray(x?.content) ? x.content.map(textOf).join('') : '';
}

/** 렌더러 안의 UI 문구 (렌더러는 i18n을 모르므로 앱이 넘긴다) */
export interface ContentLabels {
  /** 코드블록 영역 이름 (예: "코드") */
  code: string;
  copy: string;
  copied: string;
  /** MSG-04 접근할 수 없는 채널 링크 (예: "비공개 채널") */
  privateChannel: string;
  /** MSG-03 워크스페이스에서 찾을 수 없는 사용자 (예: "알 수 없는 사용자") */
  unknownUser: string;
}

/**
 * MSG-03/04 이름은 저장된 label이 아니라 ID로 지금 이름을 찾는다(이름을 바꾸면 바로 반영).
 * 못 찾으면 작성 시점 label. 채널은 null이면 접근할 수 없다 → "비공개 채널"
 */
export interface ContentResolver {
  userName?: (userId: string) => string | undefined;
  channel?: (channelId: string) => { name: string } | null | undefined;
  /** 단축 이름 → 이모지 글자. 모르면 `:name:` */
  emoji?: (name: string) => string | undefined;
  /** 이 사용자를 멘션한 칩은 강조한다 (MSG-03) */
  meId?: string;
  onUser?: (userId: string, target: HTMLElement) => void;
  onChannel?: (channelId: string) => void;
  /** MSG-04 채널 링크 주소 (06 ChannelLink: 링크 역할). 있으면 <a href>, 일반 클릭은 onChannel로 앱 안에서 이동 */
  channelHref?: (channelId: string) => string;
}

interface Ctx {
  labels: ContentLabels;
  resolve: ContentResolver;
}

function renderNodes(nodes: DocNode[] | undefined, ctx: Ctx): ReactNode[] {
  return (nodes ?? []).map((n, i) => renderNode(n, i, ctx));
}

const CHIP = 'rounded-sm px-0.5 font-semibold';

function renderNode(n: DocNode, key: number, ctx: Ctx): ReactNode {
  const { labels, resolve } = ctx;
  switch (n.type) {
    case 'text':
      return renderMarks(n.text, n.marks, key);
    case 'hardBreak':
      return <br key={key} />;
    case 'mention': {
      const a = n.attrs;
      if (a.kind !== 'user')
        return (
          <span
            key={key}
            data-mention={a.kind}
            className={`${CHIP} bg-broadcast text-fg-broadcast`}
          >
            @{a.kind}
          </span>
        );
      // 보안: 저장된 label은 보낸 사람이 마음대로 넣을 수 있으므로 쓰지 않는다
      const name = resolve.userName?.(a.userId) ?? labels.unknownUser;
      const mine = resolve.meId === a.userId;
      const cls = `${CHIP} ${mine ? 'bg-mention-bar text-fg-on-brand' : 'bg-mention text-fg-link'}`;
      return resolve.onUser ? (
        <button
          key={key}
          type="button"
          data-mention="user"
          data-user-id={a.userId}
          onClick={(e) => resolve.onUser?.(a.userId, e.currentTarget)}
          className={`${cls} focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus`}
        >
          @{name}
        </button>
      ) : (
        <span key={key} data-mention="user" data-user-id={a.userId} className={cls}>
          @{name}
        </span>
      );
    }
    case 'channelLink': {
      const c = resolve.channel?.(n.attrs.channelId);
      // 못 찾음(undefined)·접근 불가(null) 모두 "비공개 채널". 저장된 label은 쓰지 않는다
      if (!c)
        return (
          <span key={key} data-channel-link="private" className="text-fg-subtle">
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              width="12"
              height="12"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="mr-0.5 inline-block align-[-1px]"
            >
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
            #{labels.privateChannel}
          </span>
        );
      const name = c.name;
      return resolve.channelHref ? (
        <a
          key={key}
          href={resolve.channelHref(n.attrs.channelId)}
          data-channel-link={n.attrs.channelId}
          onClick={(e) => {
            // 새 탭·창(수정 키·가운데 버튼)은 브라우저에 맡기고, 일반 클릭만 앱 안에서 이동
            if (
              e.button !== 0 ||
              e.metaKey ||
              e.ctrlKey ||
              e.shiftKey ||
              e.altKey ||
              !resolve.onChannel
            )
              return;
            e.preventDefault();
            resolve.onChannel(n.attrs.channelId);
          }}
          className="font-semibold text-fg-link underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
        >
          #{name}
        </a>
      ) : (
        <span
          key={key}
          data-channel-link={n.attrs.channelId}
          className="font-semibold text-fg-link underline underline-offset-2"
        >
          #{name}
        </span>
      );
    }
    case 'emoji': {
      const ch = resolve.emoji?.(n.attrs.name);
      return ch ? (
        <span
          key={key}
          role="img"
          aria-label={`:${n.attrs.name}:`}
          title={`:${n.attrs.name}:`}
          className="text-[1.2em] leading-none"
        >
          {ch}
        </span>
      ) : (
        <Fragment key={key}>:{n.attrs.name}:</Fragment>
      );
    }
    case 'paragraph':
      return (
        <p key={key} className="min-h-[1.47em] whitespace-pre-wrap">
          {renderNodes(n.content, ctx)}
        </p>
      );
    case 'blockquote':
      return (
        <blockquote key={key} className="border-l-[3px] border-line-strong pl-3 text-fg-muted">
          {renderNodes(n.content, ctx)}
        </blockquote>
      );
    case 'bulletList':
      return (
        <ul key={key} className="list-disc pl-5">
          {renderNodes(n.content, ctx)}
        </ul>
      );
    case 'orderedList':
      return (
        <ol key={key} start={n.attrs?.start} className="list-decimal pl-5">
          {renderNodes(n.content, ctx)}
        </ol>
      );
    case 'listItem':
      return <li key={key}>{renderNodes(n.content, ctx)}</li>;
    case 'codeBlock':
      return (
        <CodeBlock
          key={key}
          code={(n.content ?? []).map(textOf).join('')}
          language={n.attrs?.language}
          labels={labels}
        />
      );
    default:
      // 계약 밖의 노드: 구조는 버리고 글자만 보여준다
      return <Fragment key={key}>{textOf(n)}</Fragment>;
  }
}

export function MessageContent({
  doc,
  fallbackText,
  labels,
  resolve = {},
}: {
  doc: Doc | null;
  fallbackText?: string;
  /** 렌더러 안 문구 (앱이 i18n으로 넘긴다. 기본값을 두지 않는다) */
  labels: ContentLabels;
  resolve?: ContentResolver;
}) {
  if (!doc) return <p className="whitespace-pre-wrap">{fallbackText ?? ''}</p>;
  return <div className="wrap-anywhere">{renderNodes(doc.content, { labels, resolve })}</div>;
}
