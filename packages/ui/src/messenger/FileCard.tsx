import {
  Download,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Presentation,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../cn.js';
import { IconButton } from '../primitives/IconButton.js';

export type FileKind =
  'image' | 'video' | 'audio' | 'pdf' | 'doc' | 'sheet' | 'slide' | 'archive' | 'code' | 'other';

/** MIME·확장자로 형식 아이콘을 고른다 */
export function fileKind(mime: string, name: string): FileKind {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (/^(xlsx?|csv|ods|numbers)$/.test(ext) || mime.includes('spreadsheet')) return 'sheet';
  if (/^(pptx?|odp|key)$/.test(ext) || mime.includes('presentation')) return 'slide';
  if (/^(docx?|odt|rtf|txt|md|hwpx?)$/.test(ext) || mime.startsWith('text/plain')) return 'doc';
  if (/^(zip|7z|rar|tar|gz|tgz|bz2)$/.test(ext) || mime.includes('zip')) return 'archive';
  if (/^(js|ts|tsx|jsx|json|py|java|go|rs|c|cpp|sh|sql|ya?ml|html|css|xml)$/.test(ext))
    return 'code';
  return 'other';
}

const ICON: Record<FileKind, typeof File> = {
  image: FileImage,
  video: FileVideo,
  audio: FileAudio,
  pdf: FileText,
  doc: FileText,
  sheet: FileSpreadsheet,
  slide: Presentation,
  archive: FileArchive,
  code: FileCode,
  other: File,
};

/** 1.2 MB 처럼 읽기 쉬운 크기 */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export interface FileCardProps {
  name: string;
  mime: string;
  size: number;
  /** 크기 옆에 붙는 상태 문구 ("처리 중…", "업로드 실패: …") */
  status?: string;
  error?: boolean;
  /** 0~1. 있으면 진행 막대를 그린다 (FILE-01) */
  progress?: number;
  progressLabel?: string;
  /** 다운로드 링크 (서명 URL). 없으면 버튼을 그리지 않는다 */
  downloadHref?: string | null;
  downloadLabel?: string;
  /** 이름을 누르면 (PDF·동영상 미리보기) */
  onOpen?: () => void;
  openLabel?: string;
  /** 업로드 취소 또는 첨부 빼기 */
  onCancel?: () => void;
  cancelLabel?: string;
  /** 오른쪽 추가 동작 (더보기 메뉴 등) */
  actions?: ReactNode;
  className?: string;
}

/** 06 §5.2 FileCard: 형식 아이콘 40 · 파일명(말줄임) · 크기 · 다운로드 · 진행 막대 · 취소 (FILE-01, 03) */
export function FileCard({
  name,
  mime,
  size,
  status,
  error,
  progress,
  progressLabel,
  downloadHref,
  downloadLabel,
  onOpen,
  openLabel,
  onCancel,
  cancelLabel,
  actions,
  className,
}: FileCardProps) {
  const Icon = ICON[fileKind(mime, name)];
  return (
    <div
      data-error={error ? 'true' : undefined}
      className={cn(
        'relative flex w-full max-w-[480px] items-center gap-3 overflow-hidden rounded-lg border bg-canvas px-3 py-2',
        error ? 'border-fg-danger' : 'border-line',
        className,
      )}
    >
      <span
        aria-hidden
        className="flex size-10 shrink-0 items-center justify-center rounded-md bg-subtle text-fg-muted"
      >
        <Icon size={22} />
      </span>
      <span className="min-w-0 flex-1">
        {onOpen ? (
          <button
            type="button"
            onClick={onOpen}
            aria-label={openLabel ? `${openLabel}: ${name}` : undefined}
            className="block max-w-full truncate rounded-sm text-left text-sm font-semibold text-fg-link underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            {name}
          </button>
        ) : (
          <span className="block truncate text-sm font-semibold text-fg" title={name}>
            {name}
          </span>
        )}
        <span className={cn('block truncate text-xs', error ? 'text-fg-danger' : 'text-fg-subtle')}>
          {formatBytes(size)}
          {status ? ` · ${status}` : ''}
        </span>
      </span>
      {downloadHref && downloadLabel && (
        <a
          href={downloadHref}
          download={name}
          aria-label={`${downloadLabel}: ${name}`}
          title={downloadLabel}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          <Download size={16} aria-hidden />
        </a>
      )}
      {actions}
      {onCancel && cancelLabel && (
        <IconButton label={`${cancelLabel}: ${name}`} icon={<X size={16} />} onClick={onCancel} />
      )}
      {progress !== undefined && (
        <span
          role="progressbar"
          aria-label={progressLabel ? `${progressLabel}: ${name}` : name}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          className="absolute inset-x-0 bottom-0 h-1 bg-subtle"
        >
          <span
            className="block h-full bg-primary transition-[width] duration-[120ms] motion-reduce:transition-none"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </span>
      )}
    </div>
  );
}
