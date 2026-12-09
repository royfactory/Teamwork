import { Inject, Injectable } from '@nestjs/common';
import { files, messages, workspaces, type Database } from '@weave/db';
import type { StorageProvider } from '@weave/providers';
import {
  TIMINGS,
  type FileDto,
  type FileUrlsBody,
  type FileUrlsResponse,
  type ListFilesResponse,
  type PrepareUploadBody,
  type PrepareUploadResponse,
} from '@weave/shared';
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { Actor } from '../../common/auth/context.js';
import { UUID } from '../../common/auth/workspace.guard.js';
import { DomainError, notFound } from '../../common/errors/domain-error.js';
import { DB, STORAGE } from '../../common/infra/tokens.js';
import { can } from '../../common/permission/policy.js';
import { Publisher } from '../../realtime/publisher/publisher.js';
import { settingsOf } from '../workspaces/workspace.mapper.js';
import { requireReadable } from '../channels/channel.repo.js';
import { toMessageDto } from '../messages/message.mapper.js';
import {
  originalKey,
  promoteUpload,
  thumbKey,
  toFileDto,
  uploadKeyOf,
  withFiles,
  type FileRow,
} from './file.repo.js';

/** MIME 형식 모양 (type/subtype). 받는 형식 자체는 제한하지 않고(FILE-03), 실제 형식은 업로드 뒤 판별한다 (FILE-06) */
const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/i;
const MB = 1024 * 1024;
const HOUR = 3_600_000;

/** file.process 작업 페이로드 (jobs/files.ts) */
export interface FileProcessJob {
  fileId: string;
}

/** 원본 5분, 썸네일 1시간 단위로 같은 URL (브라우저 캐시 재사용) */
function thumbSigning(now = Date.now()) {
  const signedAt = new Date(Math.floor(now / HOUR) * HOUR);
  // 시각을 내림했으므로 최소 1시간이 남도록 2시간으로 서명한다
  return {
    signedAt,
    ttlSec: (2 * HOUR) / 1000,
    expiresAt: new Date(signedAt.getTime() + 2 * HOUR),
  };
}

@Injectable()
export class FilesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    @Inject(Publisher) private readonly publisher: Publisher,
  ) {}

  private async load(actor: Actor, fid: string): Promise<FileRow> {
    if (!UUID.test(fid)) throw notFound();
    const [f] = await this.db
      .select()
      .from(files)
      .where(
        and(
          eq(files.workspaceId, actor.workspaceId),
          eq(files.id, fid),
          eq(files.purpose, 'attachment'),
          isNull(files.deletedAt),
        ),
      );
    if (!f) throw notFound();
    return f;
  }

  /** 볼 수 있는가: 올린 사람, 또는 붙은 대화방을 읽을 수 있는 사람 (ADM-03: 아니면 404) */
  private async assertVisible(actor: Actor, f: FileRow) {
    if (f.uploaderId === actor.userId && !f.messageId) return;
    if (!f.channelId) throw notFound();
    await requireReadable(this.db, actor.workspaceId, f.channelId, actor.userId);
  }

  /** FILE-01 업로드 준비: 크기를 워크스페이스 한도로 먼저 거르고 Presigned PUT(15분)을 준다 */
  async prepare(actor: Actor, body: PrepareUploadBody): Promise<PrepareUploadResponse> {
    if (!MIME.test(body.mime))
      throw new DomainError('FILE_TYPE_NOT_ALLOWED', '파일 형식이 올바르지 않습니다');
    const [w] = await this.db
      .select({ settings: workspaces.settings })
      .from(workspaces)
      .where(eq(workspaces.id, actor.workspaceId));
    if (!w) throw notFound();
    const maxBytes = settingsOf(w).maxFileSizeMb * MB;
    if (body.size > maxBytes)
      throw new DomainError(
        'FILE_TOO_LARGE',
        `파일 하나는 ${maxBytes / MB}MB까지 올릴 수 있습니다`,
        { maxBytes },
      );
    const id = uuidv7();
    const key = originalKey(actor.workspaceId, id);
    const [f] = await this.db
      .insert(files)
      .values({
        id,
        workspaceId: actor.workspaceId,
        uploaderId: actor.userId,
        name: body.name,
        mimeDeclared: body.mime.toLowerCase(),
        size: body.size,
        storageKey: key,
        status: 'pending',
        purpose: 'attachment',
      })
      .returning();
    const up = await this.storage.createUploadUrl(
      uploadKeyOf(f!),
      body.mime,
      body.size,
      TIMINGS.uploadUrlTtlMs / 1000,
    );
    return {
      file: toFileDto(f!),
      upload: {
        method: 'PUT',
        url: up.url,
        headers: up.headers,
        expiresAt: up.expiresAt.toISOString(),
      },
    };
  }

  /** FILE-01 업로드 완료: 스토리지에 실제로 있고 크기가 같아야 한다 → processing + 후처리 작업. 다시 불러도 같은 결과 */
  async complete(actor: Actor, fid: string): Promise<FileDto> {
    const f = await this.load(actor, fid);
    if (f.uploaderId !== actor.userId) throw notFound();
    if (f.status !== 'pending') return toFileDto(f);
    // 업로드 키의 크기를 확인하고 불변 키로 옮긴다 (이후 같은 업로드 URL로 다시 올려도 이 파일은 바뀌지 않는다)
    if (!(await promoteUpload(this.storage, f)))
      throw new DomainError('FILE_UPLOAD_INCOMPLETE', '업로드가 끝나지 않았거나 크기가 다릅니다');
    const { result } = await this.publisher.run(async (tx, events) => {
      const [row] = await tx
        .update(files)
        .set({ status: 'processing' })
        .where(
          and(
            eq(files.workspaceId, actor.workspaceId),
            eq(files.id, f.id),
            eq(files.status, 'pending'),
          ),
        )
        .returning();
      if (row)
        events.job(actor.workspaceId, 'file.process', { fileId: f.id } satisfies FileProcessJob);
      return row ?? (await this.load(actor, fid));
    });
    return toFileDto(result);
  }

  async get(actor: Actor, fid: string): Promise<FileDto> {
    const f = await this.load(actor, fid);
    await this.assertVisible(actor, f);
    return toFileDto(f);
  }

  /**
   * FILE-05 첨부만 지우기 (올린 사람·관리자). 본문이 없는 메시지의 마지막 첨부는 지울 수 없다(메시지를 지운다).
   * 붙은 메시지가 있으면 message.updated로 알린다. 스토리지는 유예 뒤 Worker가 정리한다
   */
  async remove(actor: Actor, fid: string): Promise<void> {
    const f = await this.load(actor, fid);
    await this.assertVisible(actor, f);
    if (!can(actor, 'file.delete', { isAuthor: f.uploaderId === actor.userId }))
      throw new DomainError('FORBIDDEN');
    const wid = actor.workspaceId;
    await this.publisher.run(async (tx, events) => {
      if (f.messageId) {
        const [m] = await tx
          .select()
          .from(messages)
          .where(and(eq(messages.workspaceId, wid), eq(messages.id, f.messageId)))
          .for('update');
        if (m && !m.deletedAt) {
          const [{ n }] = (await tx
            .select({ n: sql<number>`count(*)::int` })
            .from(files)
            .where(
              and(
                eq(files.workspaceId, wid),
                eq(files.messageId, m.id),
                isNull(files.deletedAt),
                ne(files.id, f.id),
              ),
            )) as [{ n: number }];
          if (n === 0 && m.contentText.trim() === '') throw new DomainError('FILE_LAST_ATTACHMENT');
        }
      }
      await tx
        .update(files)
        .set({ deletedAt: new Date(), deletedBy: actor.userId })
        .where(and(eq(files.workspaceId, wid), eq(files.id, f.id), isNull(files.deletedAt)));
      if (!f.messageId) return;
      const [m] = await tx
        .update(messages)
        .set({
          hasFiles: sql`EXISTS (SELECT 1 FROM files x WHERE x.message_id = ${f.messageId} AND x.deleted_at IS NULL)`,
        })
        .where(and(eq(messages.workspaceId, wid), eq(messages.id, f.messageId)))
        .returning();
      if (!m || m.deletedAt) return;
      const [dto] = await withFiles(tx, wid, [toMessageDto(m)]);
      events.emit(
        wid,
        'message.updated',
        { kind: 'channel', channelId: m.channelId },
        { message: dto! },
      );
    });
  }

  /**
   * FILE-02/03/06 서명 URL. 요청마다 파일별 권한을 검사하고, 볼 수 없거나 아직 없는 변형은 뺀다.
   * 원본 5분(새로 서명), 썸네일은 1시간 단위로 같은 URL. download·attachmentOnly면 Content-Disposition: attachment
   */
  async urls(actor: Actor, body: FileUrlsBody): Promise<FileUrlsResponse> {
    const ids = [...new Set(body.items.map((i) => i.fileId))];
    const rows = await this.db
      .select()
      .from(files)
      .where(
        and(
          eq(files.workspaceId, actor.workspaceId),
          inArray(files.id, ids),
          eq(files.purpose, 'attachment'),
          isNull(files.deletedAt),
        ),
      );
    const visible = new Map<string, FileRow>();
    const readable = new Map<string, boolean>();
    for (const f of rows) {
      if (f.uploaderId === actor.userId && !f.messageId) {
        visible.set(f.id, f);
        continue;
      }
      if (!f.channelId) continue;
      if (!readable.has(f.channelId))
        readable.set(
          f.channelId,
          await requireReadable(this.db, actor.workspaceId, f.channelId, actor.userId).then(
            () => true,
            () => false,
          ),
        );
      if (readable.get(f.channelId)) visible.set(f.id, f);
    }
    const out: FileUrlsResponse['urls'] = [];
    const thumbs = thumbSigning();
    for (const item of body.items) {
      const f = visible.get(item.fileId);
      if (!f || f.status === 'pending') continue;
      if (item.variant === 'original') {
        const ttlSec = TIMINGS.downloadUrlTtlMs / 1000;
        const inline = !item.download && !f.attachmentOnly && f.previewKind !== 'none';
        out.push({
          fileId: f.id,
          variant: 'original',
          url: await this.storage.createDownloadUrl(f.storageKey, {
            ttlSec,
            filename: f.name,
            inline,
            // 인라인으로 보여줄 때는 판별한 실제 형식으로만 (브라우저가 다른 형식으로 해석하지 않게)
            contentType: inline ? (f.mimeDetected ?? undefined) : 'application/octet-stream',
          }),
          expiresAt: new Date(Date.now() + ttlSec * 1000).toISOString(),
        });
        continue;
      }
      const size = Number(item.variant.slice('thumb_'.length));
      if (f.attachmentOnly || !f.thumbSizes.includes(size)) continue;
      out.push({
        fileId: f.id,
        variant: item.variant,
        url: await this.storage.createDownloadUrl(thumbKey(actor.workspaceId, f.id, size), {
          ttlSec: thumbs.ttlSec,
          signedAt: thumbs.signedAt,
          inline: !item.download,
          contentType: 'image/webp',
        }),
        expiresAt: thumbs.expiresAt.toISOString(),
      });
    }
    return { urls: out };
  }

  /** FILE-04 대화방 파일 목록, 최신순 (지운 메시지·지운 첨부 제외) */
  async listChannel(
    actor: Actor,
    cid: string,
    q: { cursor?: string | undefined; limit: number },
  ): Promise<ListFilesResponse> {
    await requireReadable(this.db, actor.workspaceId, cid, actor.userId);
    const cur = q.cursor ? Buffer.from(q.cursor, 'base64url').toString().split('|') : null;
    if (cur && (cur.length !== 2 || !UUID.test(cur[1]!) || Number.isNaN(Date.parse(cur[0]!))))
      throw new DomainError('VALIDATION_FAILED', '커서가 올바르지 않습니다');
    const rows = await this.db
      .select({ f: files, at: sql<string>`${files.createdAt}::text` })
      .from(files)
      .innerJoin(messages, and(eq(messages.id, files.messageId), isNull(messages.deletedAt)))
      .where(
        and(
          eq(files.workspaceId, actor.workspaceId),
          eq(files.channelId, cid),
          isNull(files.deletedAt),
          cur
            ? sql`(${files.createdAt}, ${files.id}) < (${cur[0]}::timestamptz, ${cur[1]}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(files.createdAt), desc(files.id))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      files: page.map((r) => toFileDto(r.f)),
      nextCursor:
        rows.length > q.limit && last
          ? Buffer.from(`${last.at}|${last.f.id}`).toString('base64url')
          : null,
    };
  }
}
