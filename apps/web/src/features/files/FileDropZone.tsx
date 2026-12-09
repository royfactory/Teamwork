import { LIMITS } from '@weave/shared';
import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { t } from '../../i18n';
import { useUploads } from '../../stores/uploads';
import { useWorkspaces } from '../../stores/workspace';

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

/**
 * FILE-01 끌어다 놓기 영역 (대화방 화면 전체, 스레드 패널 전체, 스레드 모아보기 항목).
 * 놓은 파일은 그 영역의 작성기(uploadKey) 업로드로 넘긴다. 오버레이는 장식(aria-hidden) — 키보드는 📎 버튼
 */
export function useFileDrop(wid: string, uploadKey: string, enabled = true) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const maxMb = useWorkspaces((s) => s.byWs[wid]?.maxFileSizeMb ?? LIMITS.fileMaxSizeMbDefault);
  if (!enabled) return { dragging: false, handlers: {} };
  return {
    dragging,
    handlers: {
      onDragEnter: (e: DragEvent) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth.current++;
        setDragging(true);
      },
      onDragOver: (e: DragEvent) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      },
      onDragLeave: (e: DragEvent) => {
        if (!hasFiles(e)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setDragging(false);
      },
      onDrop: (e: DragEvent) => {
        depth.current = 0;
        setDragging(false);
        if (!hasFiles(e)) return;
        e.preventDefault();
        useUploads.getState().add(wid, uploadKey, Array.from(e.dataTransfer.files), maxMb);
      },
    },
  };
}

export function DropOverlay({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-mention/90 text-sm font-semibold text-fg-link"
    >
      {t('file.dropHere')}
    </div>
  );
}

/** 영역 하나를 감싸는 간단한 형태 (스레드 모아보기) */
export function FileDropZone({
  wid,
  uploadKey,
  children,
}: {
  wid: string;
  uploadKey: string;
  children: ReactNode;
}) {
  const { dragging, handlers } = useFileDrop(wid, uploadKey);
  return (
    <div className="relative" {...handlers}>
      <DropOverlay show={dragging} />
      {children}
    </div>
  );
}
