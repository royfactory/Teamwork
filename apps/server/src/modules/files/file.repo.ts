import { files } from '@weave/db';
import { THUMB_SIZES, type FileDto, type MessageDto } from '@weave/shared';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { DbOrTx } from '../../common/db/tx.js';

export type FileRow = typeof files.$inferSelect;

/** 스토리지 키 (04 §8.3) */
export const originalKey = (wid: string, fid: string) => `ws/${wid}/files/${fid}/original`;
export const thumbKey = (wid: string, fid: string, size: number) =>
  `ws/${wid}/files/${fid}/thumb_${size}.webp`;
/**
 * 브라우저가 Presigned PUT으로 올리는 키. 완료할 때 서버가 불변 키(storage_key)로 복사하고 이 키는 지운다 —
 * URL을 만료 전에 다시 써도(내용·크기 바꿔치기) 확인을 마친 파일에는 영향이 없다
 */
export const uploadKeyOf = (f: Pick<FileRow, 'id' | 'workspaceId' | 'uploaderId' | 'purpose'>) =>
  f.purpose === 'avatar'
    ? `users/${f.uploaderId}/avatar/uploads/${f.id}`
    : `ws/${f.workspaceId}/uploads/${f.id}`;

export const fileKeys = (
  f: Pick<FileRow, 'storageKey' | 'thumbSizes' | 'workspaceId' | 'id' | 'uploaderId' | 'purpose'>,
) => [
  f.storageKey,
  uploadKeyOf(f),
  ...(f.workspaceId ? f.thumbSizes.map((s) => thumbKey(f.workspaceId!, f.id, s)) : []),
];

/**
 * 업로드 키 → 불변 키. 크기가 다르면(또는 없으면) false. 복사한 뒤 업로드 키를 지우고 불변 키 크기를 한 번 더 본다
 */
export async function promoteUpload(
  storage: {
    head(k: string): Promise<{ size: number } | null>;
    copy(a: string, b: string): Promise<void>;
    delete(k: string[]): Promise<void>;
  },
  f: Pick<FileRow, 'id' | 'workspaceId' | 'uploaderId' | 'purpose' | 'storageKey' | 'size'>,
): Promise<boolean> {
  const up = uploadKeyOf(f);
  const head = await storage.head(up);
  if (!head || head.size !== f.size) {
    if (head) await storage.delete([up]);
    return false;
  }
  await storage.copy(up, f.storageKey);
  await storage.delete([up]);
  const fixed = await storage.head(f.storageKey);
  return !!fixed && fixed.size === f.size;
}

export function toFileDto(f: FileRow): FileDto {
  return {
    id: f.id,
    uploaderId: f.uploaderId,
    channelId: f.channelId,
    messageId: f.messageId,
    name: f.name,
    size: f.size,
    mime: f.mimeDetected ?? f.mimeDeclared ?? 'application/octet-stream',
    status: f.status,
    previewKind: f.previewKind,
    width: f.width,
    height: f.height,
    thumbSizes: f.thumbSizes.filter((s): s is (typeof THUMB_SIZES)[number] =>
      (THUMB_SIZES as readonly number[]).includes(s),
    ) as FileDto['thumbSizes'],
    attachmentOnly: f.attachmentOnly,
    createdAt: f.createdAt.toISOString(),
  };
}

/** FILE-01 메시지별 첨부 (지운 첨부 제외, 첨부 순서). 메시지 수와 무관하게 쿼리 한 번 */
export async function messageFiles(
  db: DbOrTx,
  wid: string,
  messageIds: string[],
): Promise<Map<string, FileDto[]>> {
  const map = new Map<string, FileDto[]>();
  if (messageIds.length === 0) return map;
  const rows = await db
    .select()
    .from(files)
    .where(
      and(
        eq(files.workspaceId, wid),
        inArray(files.messageId, messageIds),
        isNull(files.deletedAt),
      ),
    )
    .orderBy(asc(files.sortOrder), asc(files.createdAt));
  for (const f of rows) map.set(f.messageId!, [...(map.get(f.messageId!) ?? []), toFileDto(f)]);
  return map;
}

/** 메시지 DTO에 첨부를 채운다. 지운 메시지(placeholder)에는 첨부를 보이지 않는다 */
export async function withFiles<T extends MessageDto>(
  db: DbOrTx,
  wid: string,
  dtos: T[],
): Promise<T[]> {
  const map = await messageFiles(
    db,
    wid,
    dtos.filter((d) => !d.deletedAt).map((d) => d.id),
  );
  return dtos.map((d) => (d.deletedAt ? d : { ...d, files: map.get(d.id) ?? [] }));
}
