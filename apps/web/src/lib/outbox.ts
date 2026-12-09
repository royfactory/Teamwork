import type { Doc, FileDto } from '@weave/shared';

// RT-05 전송 대기열 보관소 (IndexedDB). 새로고침하거나 브라우저를 닫았다 열어도 보내지 못한 메시지가 남는다.
// IndexedDB를 쓸 수 없으면(사생활 보호 모드 등) 메모리로 대신한다.

export interface OutboxItem {
  clientMsgId: string;
  userId: string;
  wid: string;
  channelId: string;
  contentJson: Doc | null;
  contentText: string;
  createdAt: string;
  /** THR-01 스레드 답글 */
  threadRootId?: string | null;
  /** THR-03 채널에도 보내기 */
  alsoSendToChannel?: boolean;
  /** FILE-01 업로드가 끝난 파일만 큐에 넣는다 (같은 clientMsgId로 다시 보내도 같은 파일) */
  files?: FileDto[];
  /** true: 다시 연결되면 자동으로 보낸다(네트워크 오류). false: 서버가 거절해 [재전송]을 눌러야 한다 */
  auto: boolean;
}

const DB = 'weave-outbox';
const STORE = 'messages';

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memory = new Map<string, OutboxItem>();

function open(): Promise<IDBDatabase | null> {
  dbPromise ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore(STORE, { keyPath: 'clientMsgId' });
        store.createIndex('userId', 'userId');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function run<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve) => {
        if (!db) return resolve(undefined);
        try {
          const tx = db.transaction(STORE, mode);
          const req = fn(tx.objectStore(STORE));
          tx.oncomplete = () => resolve(req.result);
          tx.onerror = () => resolve(undefined);
          tx.onabort = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      }),
  );
}

/** 보낸 순서(createdAt, 같으면 uuidv7 clientMsgId) */
const byOrder = (a: OutboxItem, b: OutboxItem) =>
  a.createdAt.localeCompare(b.createdAt) || a.clientMsgId.localeCompare(b.clientMsgId);

export const outbox = {
  async put(item: OutboxItem): Promise<void> {
    memory.set(item.clientMsgId, item);
    await run('readwrite', (s) => s.put(item));
  },
  async remove(clientMsgId: string): Promise<void> {
    memory.delete(clientMsgId);
    await run('readwrite', (s) => s.delete(clientMsgId));
  },
  async get(clientMsgId: string): Promise<OutboxItem | undefined> {
    return (
      (await run<OutboxItem>('readonly', (s) => s.get(clientMsgId))) ?? memory.get(clientMsgId)
    );
  },
  /** 이 사용자의 대기열 전체를 보낸 순서대로 */
  async list(userId: string): Promise<OutboxItem[]> {
    const db = await open();
    const rows = db
      ? ((await run<OutboxItem[]>('readonly', (s) => s.index('userId').getAll(userId))) ?? [])
      : [...memory.values()].filter((i) => i.userId === userId);
    return rows.sort(byOrder);
  },
  /** ADM-02/WS-06 빠진 워크스페이스의 대기열을 버린다 (다시 보내도 서버가 거절한다) */
  async removeWorkspace(userId: string, wid: string): Promise<void> {
    for (const i of await this.list(userId)) if (i.wid === wid) await this.remove(i.clientMsgId);
  },
  /** 테스트용 */
  async clear(): Promise<void> {
    memory.clear();
    await run('readwrite', (s) => s.clear());
  },
};
