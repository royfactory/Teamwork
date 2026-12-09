import type { FileUrlsResponse, FileVariant } from '@weave/shared';
import { LIMITS } from '@weave/shared';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { viaBasePath } from './basePath';

// FILE-02/03 서명 URL (POST /files/urls). <img>·다운로드 링크는 Bearer를 보낼 수 없어서 짧은 서명 URL을 받는다.
// 같은 URL을 만료 전까지 다시 쓰고(브라우저 캐시), 한 화면에서 필요한 것을 한 번에(최대 100개) 묶어 요청한다

type Key = string;
interface Entry {
  url: string;
  expiresAt: number;
}
const cache = new Map<Key, Entry>();
const waiting = new Map<Key, Array<(url: string | null) => void>>();
const pending = new Map<
  string,
  Array<{ key: Key; fileId: string; variant: FileVariant; download: boolean }>
>();
const listeners = new Set<() => void>();
/** 만료 30초 전부터는 새로 받는다 */
export const URL_REFRESH_MARGIN_MS = 30_000;

export const urlKey = (fileId: string, variant: FileVariant, download = false) =>
  `${fileId}:${variant}:${download ? 'd' : 'v'}`;

export function cachedUrl(key: Key, now = Date.now()): string | null {
  const e = cache.get(key);
  return e && e.expiresAt - now > URL_REFRESH_MARGIN_MS ? e.url : null;
}

async function flush(wid: string) {
  const batch = pending.get(wid) ?? [];
  pending.delete(wid);
  for (let i = 0; i < batch.length; i += LIMITS.fileUrlsBatchMax) {
    const part = batch.slice(i, i + LIMITS.fileUrlsBatchMax);
    try {
      const r = await api<FileUrlsResponse>('POST', `/workspaces/${wid}/files/urls`, {
        items: part.map((p) => ({
          fileId: p.fileId,
          variant: p.variant,
          ...(p.download ? { download: true } : {}),
        })),
      });
      for (const u of r.urls) {
        for (const d of [false, true]) {
          const k = urlKey(u.fileId, u.variant, d);
          if (part.some((p) => p.key === k))
            cache.set(k, { url: viaBasePath(u.url), expiresAt: Date.parse(u.expiresAt) });
        }
      }
    } catch {
      // 받지 못한 항목은 null로 알린다(카드는 아이콘으로 보인다)
    }
    for (const p of part) {
      const cbs = waiting.get(p.key) ?? [];
      waiting.delete(p.key);
      cbs.forEach((cb) => cb(cache.get(p.key)?.url ?? null));
    }
  }
  listeners.forEach((l) => l());
}

/** 서명 URL 하나. 같은 틱에 요청한 것들은 한 번의 POST로 묶는다 */
export function getFileUrl(
  wid: string,
  fileId: string,
  variant: FileVariant,
  download = false,
): Promise<string | null> {
  const key = urlKey(fileId, variant, download);
  const hit = cachedUrl(key);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve) => {
    const cbs = waiting.get(key);
    if (cbs) return cbs.push(resolve);
    waiting.set(key, [resolve]);
    const list = pending.get(wid) ?? [];
    if (list.length === 0) queueMicrotask(() => void flush(wid));
    list.push({ key, fileId, variant, download });
    pending.set(wid, list);
  });
}

/** 컴포넌트용: 만료되면 다시 받는다 */
export function useFileUrl(
  wid: string,
  fileId: string | null,
  variant: FileVariant,
  download = false,
) {
  const [url, setUrl] = useState<string | null>(() =>
    fileId ? cachedUrl(urlKey(fileId, variant, download)) : null,
  );
  useEffect(() => {
    if (!fileId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      void getFileUrl(wid, fileId, variant, download).then((u) => {
        if (!alive) return;
        setUrl(u);
        const e = cache.get(urlKey(fileId, variant, download));
        if (e)
          timer = setTimeout(
            load,
            Math.max(1_000, e.expiresAt - Date.now() - URL_REFRESH_MARGIN_MS),
          );
      });
    load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [wid, fileId, variant, download]);
  return url;
}

/** 테스트용 */
export function clearFileUrlCache() {
  cache.clear();
  waiting.clear();
  pending.clear();
}
