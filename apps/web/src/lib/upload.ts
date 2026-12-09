import { LIMITS, type FileDto, type PrepareUploadResponse } from '@weave/shared';
import { api } from '../api/client';
import { viaBasePath } from './basePath';

// FILE-01 업로드 상태 머신 (04 §8.3): 준비(POST /files) → 스토리지로 PUT(진행률) → 완료 알림(POST /files/:id/complete)
// 완료된(processing 또는 ready) 파일의 id를 메시지 fileIds로 보낸다. 처리 중이어도 붙일 수 있다

export type UploadState =
  'queued' | 'preparing' | 'uploading' | 'completing' | 'done' | 'error' | 'canceled';

export interface Upload {
  /** 화면 키 (서버 id가 생기기 전부터 쓴다) */
  key: string;
  name: string;
  size: number;
  mime: string;
  state: UploadState;
  /** 0~1 */
  progress: number;
  file: FileDto | null;
  error: string | null;
  /** 이미지 미리보기 (URL.createObjectURL) */
  previewUrl: string | null;
}

export type UploadEvent =
  | { type: 'preparing' }
  | { type: 'prepared'; file: FileDto }
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'completed'; file: FileDto }
  | { type: 'failed'; error: string }
  | { type: 'cancel' };

const TERMINAL: UploadState[] = ['done', 'error', 'canceled'];

/** 순수 전이. 끝난 업로드(done·error·canceled)는 더 바뀌지 않는다(늦게 온 진행률·응답 무시) */
export function transition(u: Upload, e: UploadEvent): Upload {
  if (TERMINAL.includes(u.state)) return u;
  switch (e.type) {
    case 'preparing':
      return u.state === 'queued' ? { ...u, state: 'preparing' } : u;
    case 'prepared':
      return { ...u, state: 'uploading', file: e.file, progress: 0 };
    case 'progress':
      if (u.state !== 'uploading') return u;
      return { ...u, progress: e.total > 0 ? Math.min(1, e.loaded / e.total) : 0 };
    case 'completed':
      return { ...u, state: 'done', progress: 1, file: e.file };
    case 'failed':
      return { ...u, state: 'error', error: e.error };
    case 'cancel':
      return { ...u, state: 'canceled' };
  }
}

export type RejectReason = 'tooLarge' | 'tooMany' | 'empty';

/** FILE-01 보내기 전에 막는다: 한 번에 10개, 워크스페이스 크기 한도, 빈 파일 */
export function validateFiles(
  files: Array<Pick<File, 'name' | 'size'>>,
  alreadyAttached: number,
  maxFileSizeMb: number,
): { accepted: number[]; rejected: Array<{ index: number; name: string; reason: RejectReason }> } {
  const accepted: number[] = [];
  const rejected: Array<{ index: number; name: string; reason: RejectReason }> = [];
  const max = maxFileSizeMb * 1024 * 1024;
  files.forEach((f, index) => {
    if (f.size === 0) rejected.push({ index, name: f.name, reason: 'empty' });
    else if (f.size > max) rejected.push({ index, name: f.name, reason: 'tooLarge' });
    else if (alreadyAttached + accepted.length >= LIMITS.filesPerMessage)
      rejected.push({ index, name: f.name, reason: 'tooMany' });
    else accepted.push(index);
  });
  return { accepted, rejected };
}

/** 붙여넣은 스크린샷처럼 이름이 없거나 같은 이름이면 시각을 붙인다 */
export function uploadName(f: Pick<File, 'name' | 'type'>, now = new Date()): string {
  if (f.name && f.name !== 'image.png') return f.name;
  const ext = f.type.split('/')[1] ?? 'png';
  const ts = now.toISOString().replace(/[:T]/g, '-').slice(0, 19);
  return `screenshot-${ts}.${ext}`;
}

/** 스토리지로 PUT (진행률을 받으려고 XHR). 취소되면 AbortError */
export function putWithProgress(
  target: PrepareUploadResponse['upload'],
  body: Blob,
  onProgress: (loaded: number, total: number) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(target.method, viaBasePath(target.url));
    for (const [k, v] of Object.entries(target.headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => onProgress(e.loaded, e.total || body.size);
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`PUT ${xhr.status}`));
    xhr.onerror = () => reject(new Error('network'));
    xhr.onabort = () => reject(new DOMException('aborted', 'AbortError'));
    signal.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

/** 한 파일을 끝까지 올린다. 이벤트는 transition에 넘긴다 */
export async function runUpload(
  wid: string,
  file: File,
  name: string,
  emit: (e: UploadEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  emit({ type: 'preparing' });
  let prepared: PrepareUploadResponse | null = null;
  try {
    prepared = await api<PrepareUploadResponse>('POST', `/workspaces/${wid}/files`, {
      name,
      size: file.size,
      mime: file.type || 'application/octet-stream',
    });
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    emit({ type: 'prepared', file: prepared.file });
    await putWithProgress(
      prepared.upload,
      file,
      (l, t) => emit({ type: 'progress', loaded: l, total: t }),
      signal,
    );
    const done = await api<FileDto>(
      'POST',
      `/workspaces/${wid}/files/${prepared.file.id}/complete`,
    );
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    emit({ type: 'completed', file: done });
  } catch (e) {
    if ((e as Error).name === 'AbortError') {
      emit({ type: 'cancel' });
      // 붙지 않은 업로드는 서버가 24시간 뒤 정리하지만, 바로 지워 둔다
      if (prepared)
        void api('DELETE', `/workspaces/${wid}/files/${prepared.file.id}`).catch(() => {});
      return;
    }
    emit({ type: 'failed', error: (e as { code?: string }).code ?? (e as Error).message });
  }
}
