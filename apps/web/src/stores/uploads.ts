import { LIMITS, type FileDto } from '@weave/shared';
import { create } from 'zustand';
import { api } from '../api/client';
import { t } from '../i18n';
import {
  runUpload,
  transition,
  uploadName,
  validateFiles,
  type RejectReason,
  type Upload,
  type UploadEvent,
} from '../lib/upload';

// FILE-01 작성기별 업로드 (키는 draftKey: 대화방 `cid:`, 스레드 `cid:rootId`).
// 대화방을 옮겨도 업로드는 계속되고 돌아오면 그대로 보인다. 보낼 때는 끝난(done) 파일만 넘긴다.
// 화면 낭독용 알림(거절 alert, 완료·실패 polite)도 작성기 키별로 둔다 — 진행률은 읽지 않는다

export interface UploadNotice {
  id: number;
  text: string;
  kind: 'alert' | 'polite';
}

interface UploadsStore {
  byKey: Record<string, Upload[]>;
  notices: Record<string, UploadNotice>;
  /** 받은 파일을 검사해 올리기 시작한다. 거절한 파일과 이유를 돌려준다(알림도 남긴다) */
  add(
    wid: string,
    key: string,
    files: File[],
    maxFileSizeMb: number,
  ): Array<{ name: string; reason: RejectReason }>;
  /** 진행 중이면 취소, 끝났으면 첨부에서 뺀다 (서버의 붙지 않은 파일도 지운다) */
  remove(wid: string, key: string, uploadKey: string): void;
  /** 실패한 업로드를 같은 파일로 다시 올린다 (새 키 — 이전 시도의 늦은 응답은 무시된다) */
  retry(wid: string, key: string, uploadKey: string): void;
  /** 보낸 뒤: 목록만 비운다 (파일은 메시지에 붙었다) */
  clear(key: string): void;
  emit(key: string, uploadKey: string, e: UploadEvent): void;
  announce(key: string, text: string, kind: UploadNotice['kind']): void;
  dismiss(key: string): void;
}

const controllers = new Map<string, AbortController>();
/** 다시 시도할 때 쓰는 원본 File (상태에는 직렬화할 수 있는 값만 둔다) */
const sources = new Map<string, File>();
let seq = 0;
let noticeSeq = 0;

export function rejectText(list: Array<{ name: string; reason: RejectReason }>, maxMb: number) {
  return list
    .map((r) =>
      r.reason === 'tooLarge'
        ? t('file.rejectTooLarge', { name: r.name, max: maxMb })
        : r.reason === 'tooMany'
          ? t('file.rejectTooMany', { name: r.name, max: LIMITS.filesPerMessage })
          : t('file.rejectEmpty', { name: r.name }),
    )
    .join(' ');
}

function fresh(file: File, name: string): Upload {
  return {
    key: `up-${Date.now()}-${seq++}`,
    name,
    size: file.size,
    mime: file.type || 'application/octet-stream',
    state: 'queued',
    progress: 0,
    file: null,
    error: null,
    previewUrl:
      file.type.startsWith('image/') && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : null,
  };
}

export const useUploads = create<UploadsStore>((set, get) => {
  const start = (wid: string, key: string, u: Upload, file: File) => {
    const ac = new AbortController();
    controllers.set(u.key, ac);
    sources.set(u.key, file);
    void runUpload(wid, file, u.name, (e) => get().emit(key, u.key, e), ac.signal).finally(() =>
      controllers.delete(u.key),
    );
  };
  const drop = (u: Upload) => {
    if (u.previewUrl) URL.revokeObjectURL(u.previewUrl);
    sources.delete(u.key);
  };
  return {
    byKey: {},
    notices: {},
    add(wid, key, files, maxFileSizeMb) {
      const current = (get().byKey[key] ?? []).filter(
        (u) => u.state !== 'canceled' && u.state !== 'error',
      );
      const { accepted, rejected } = validateFiles(files, current.length, maxFileSizeMb);
      const now = new Date();
      const added = accepted.map((i) => ({
        file: files[i]!,
        u: fresh(files[i]!, uploadName(files[i]!, now)),
      }));
      if (added.length)
        set((s) => ({
          byKey: { ...s.byKey, [key]: [...(s.byKey[key] ?? []), ...added.map((f) => f.u)] },
        }));
      for (const { u, file } of added) start(wid, key, u, file);
      const out = rejected.map((r) => ({ name: r.name, reason: r.reason }));
      if (out.length) get().announce(key, rejectText(out, maxFileSizeMb), 'alert');
      return out;
    },
    remove(wid, key, uploadKey) {
      const u = get().byKey[key]?.find((x) => x.key === uploadKey);
      if (!u) return;
      const ac = controllers.get(uploadKey);
      if (ac) ac.abort();
      else if (u.state === 'done' && u.file)
        void api('DELETE', `/workspaces/${wid}/files/${u.file.id}`).catch(() => {});
      drop(u);
      set((s) => ({
        byKey: { ...s.byKey, [key]: (s.byKey[key] ?? []).filter((x) => x.key !== uploadKey) },
      }));
    },
    retry(wid, key, uploadKey) {
      const list = get().byKey[key] ?? [];
      const old = list.find((x) => x.key === uploadKey);
      const file = sources.get(uploadKey);
      if (!old || !file || old.state !== 'error') return;
      const u = fresh(file, old.name);
      drop(old);
      set((s) => ({
        byKey: {
          ...s.byKey,
          [key]: (s.byKey[key] ?? []).map((x) => (x.key === uploadKey ? u : x)),
        },
      }));
      start(wid, key, u, file);
    },
    clear(key) {
      for (const u of get().byKey[key] ?? []) drop(u);
      set((s) => {
        const { [key]: _gone, ...rest } = s.byKey;
        return { byKey: rest };
      });
    },
    emit(key, uploadKey, e) {
      const before = get().byKey[key]?.find((u) => u.key === uploadKey);
      if (!before) return;
      const after = transition(before, e);
      if (after === before) return;
      set((s) => ({
        byKey: {
          ...s.byKey,
          [key]: (s.byKey[key] ?? []).map((u) => (u.key === uploadKey ? after : u)),
        },
      }));
      if (after.state === 'done' && before.state !== 'done')
        get().announce(key, t('file.uploadDone', { name: after.name }), 'polite');
      if (after.state === 'error' && before.state !== 'error')
        get().announce(key, t('file.uploadFailedNamed', { name: after.name }), 'polite');
    },
    announce(key, text, kind) {
      set((s) => ({ notices: { ...s.notices, [key]: { id: ++noticeSeq, text, kind } } }));
    },
    dismiss(key) {
      set((s) => {
        const { [key]: _gone, ...rest } = s.notices;
        return { notices: rest };
      });
    },
  };
});

/** 작성기 상태: 업로드 중이면 전송을 막고, 끝난 파일만 보낸다 */
export function uploadSummary(list: Upload[] | undefined): { busy: boolean; files: FileDto[] } {
  const items = list ?? [];
  return {
    busy: items.some(
      (u) =>
        u.state === 'queued' ||
        u.state === 'preparing' ||
        u.state === 'uploading' ||
        u.state === 'completing',
    ),
    files: items.filter((u) => u.state === 'done' && u.file).map((u) => u.file!),
  };
}
