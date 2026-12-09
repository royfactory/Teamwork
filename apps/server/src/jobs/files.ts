import { files, messages, users, workspaces } from '@weave/db';
import type { StorageProvider } from '@weave/providers';
import {
  ATTACHMENT_ONLY_MIME_TYPES,
  AVATAR_SIZES,
  IMAGE_MIME_TYPES,
  LIMITS,
  THUMB_SIZES,
} from '@weave/shared';
import { and, eq } from 'drizzle-orm';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import { thumbKey, withFiles } from '../modules/files/file.repo.js';
import type { FileProcessJob } from '../modules/files/files.service.js';
import { toMessageDto } from '../modules/messages/message.mapper.js';
import { emitUserUpdated } from '../modules/users/timezone.js';
import { toWorkspaceInfoDto } from '../modules/workspaces/workspace.mapper.js';
import type { JobHandler } from './runner.js';

/** 썸네일을 만들 이미지 원본 크기 상한 (그보다 크면 아이콘 카드로 보여준다) */
const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
const AVATAR_MAX_BYTES = LIMITS.avatarMaxSizeMb * 1024 * 1024;
/** 디코딩 폭탄 방지: 픽셀 수 상한 (약 1억 픽셀) */
const MAX_PIXELS = 100_000_000;

/** FILE-06 실제 형식이 실행 파일이면 미리보기를 막는다 */
const EXECUTABLE_MIME = new Set([
  'application/x-msdownload',
  'application/vnd.microsoft.portable-executable',
  'application/x-dosexec',
  'application/x-elf',
  'application/x-executable',
  'application/x-sharedlib',
  'application/x-mach-binary',
  'application/x-msi',
  'application/java-archive',
  'application/x-apple-diskimage',
]);
/** 내용으로 판별되지 않는 텍스트 기반 위험 형식은 확장자·선언 형식으로도 막는다 */
const RISKY_EXT = /\.(svg|svgz|html?|xhtml|xml|js|mjs|hta)$/i;

export interface FileClassification {
  mimeDetected: string | null;
  previewKind: 'image' | 'pdf' | 'video' | 'none';
  attachmentOnly: boolean;
}

/**
 * FILE-02/03/06 실제 형식으로 분류한다 (선언 형식·확장자는 미리보기를 켜는 데 쓰지 않는다).
 * - 미리보기 종류는 **판별한 형식**으로만 정한다 (png로 올린 exe는 none)
 * - SVG·HTML·XML 등은 선언·확장자만으로도 attachmentOnly
 */
export function classify(
  detected: string | undefined,
  declared: string | null,
  name: string,
): FileClassification {
  const risky =
    (detected && EXECUTABLE_MIME.has(detected)) ||
    [detected, declared].some(
      (m) => m && (ATTACHMENT_ONLY_MIME_TYPES as readonly string[]).includes(m),
    ) ||
    RISKY_EXT.test(name);
  const previewKind =
    risky || !detected
      ? 'none'
      : (IMAGE_MIME_TYPES as readonly string[]).includes(detected)
        ? 'image'
        : detected === 'application/pdf'
          ? 'pdf'
          : detected === 'video/mp4' || detected === 'video/webm'
            ? 'video'
            : 'none';
  return { mimeDetected: detected ?? null, previewKind, attachmentOnly: !!risky };
}

/** FILE-02/06 Worker: 실제 형식 판별 → 이미지면 360/720/1440 webp 썸네일(EXIF 제거) → ready/failed → message.updated */
export function processFile(storage: StorageProvider): JobHandler {
  return async (tx, events, job) => {
    const p = job.payload as FileProcessJob;
    if (!job.workspaceId) return;
    const wid = job.workspaceId;
    const [f] = await tx
      .select()
      .from(files)
      .where(and(eq(files.workspaceId, wid), eq(files.id, p.fileId)))
      .for('update');
    if (!f || f.deletedAt || f.status !== 'processing') return;
    // 처리 직전에 크기를 다시 본다 (완료할 때 확인한 것과 다르면 실패)
    const stored = await storage.head(f.storageKey);
    if (!stored || stored.size !== f.size) {
      await tx
        .update(files)
        .set({ status: 'failed', previewKind: 'none' })
        .where(eq(files.id, f.id));
      return;
    }
    const head = await storage.getRange(f.storageKey, 0, 4100);
    const detected = (await fileTypeFromBuffer(head))?.mime;
    const c = classify(detected, f.mimeDeclared, f.name);
    let width: number | null = null;
    let height: number | null = null;
    const thumbSizes: number[] = [];
    let status: 'ready' | 'failed' = 'ready';
    if (c.previewKind === 'image' && f.size <= MAX_IMAGE_BYTES) {
      try {
        const original = await storage.get(f.storageKey, { maxBytes: MAX_IMAGE_BYTES });
        const animated = detected === 'image/gif' || detected === 'image/webp';
        const meta = await sharp(original, { animated, limitInputPixels: MAX_PIXELS }).metadata();
        // EXIF 방향을 적용한 크기 (세로 사진이 가로로 잡히지 않게)
        const rotated = (meta.orientation ?? 1) >= 5;
        width = (rotated ? meta.height : meta.width) ?? null;
        height = (rotated ? meta.width : (meta.pageHeight ?? meta.height)) ?? null;
        const longest = Math.max(width ?? 0, height ?? 0);
        for (const size of THUMB_SIZES) {
          // 원본보다 큰 썸네일은 만들지 않는다 (가장 작은 360은 항상)
          if (size !== THUMB_SIZES[0] && longest < size) continue;
          const thumb = await sharp(original, { animated, limitInputPixels: MAX_PIXELS })
            .rotate() // EXIF 방향 적용. 출력에 메타데이터(EXIF·GPS)를 넣지 않는다 (sharp 기본)
            .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 80 })
            .toBuffer();
          await storage.put(thumbKey(wid, f.id, size), thumb, 'image/webp');
          thumbSizes.push(size);
        }
      } catch {
        // 깨진 이미지·지원하지 않는 변형: 미리보기 없이 파일 카드로 보여준다
        status = 'failed';
      }
    }
    const [row] = await tx
      .update(files)
      .set({
        status,
        mimeDetected: c.mimeDetected,
        previewKind: status === 'failed' ? 'none' : c.previewKind,
        attachmentOnly: c.attachmentOnly,
        width: status === 'failed' ? null : width,
        height: status === 'failed' ? null : height,
        thumbSizes: status === 'failed' ? [] : thumbSizes,
      })
      .where(eq(files.id, f.id))
      .returning();
    if (!row?.messageId) return;
    const [m] = await tx
      .select()
      .from(messages)
      .where(and(eq(messages.workspaceId, wid), eq(messages.id, row.messageId)));
    if (!m || m.deletedAt) return;
    const [dto] = await withFiles(tx, wid, [toMessageDto(m)]);
    events.emit(
      wid,
      'message.updated',
      { kind: 'channel', channelId: m.channelId },
      { message: dto! },
    );
  };
}

/** avatar.process 작업 페이로드 */
export interface AvatarProcessJob {
  fileId: string;
  userId: string;
}

export const avatarVersionKey = (uid: string, version: number) => `users/${uid}/avatar/v${version}`;

/** AUTH-06 Worker: 이미지인지 확인 → 정사각형 32/72/192 webp(EXIF 제거) → users.avatar_key·avatar_version → user.updated */
export function processAvatar(storage: StorageProvider): JobHandler {
  return async (tx, events, job) => {
    const p = job.payload as AvatarProcessJob;
    const [f] = await tx
      .select()
      .from(files)
      .where(
        and(eq(files.id, p.fileId), eq(files.purpose, 'avatar'), eq(files.uploaderId, p.userId)),
      )
      .for('update');
    if (!f || f.deletedAt || f.status !== 'processing') return;
    const stored = await storage.head(f.storageKey);
    if (!stored || stored.size !== f.size) {
      await tx
        .update(files)
        .set({ status: 'failed', deletedAt: new Date() })
        .where(eq(files.id, f.id));
      return;
    }
    const original = await storage.get(f.storageKey, { maxBytes: AVATAR_MAX_BYTES });
    const detected = (await fileTypeFromBuffer(original.subarray(0, 4100)))?.mime;
    const done = (status: 'ready' | 'failed') =>
      tx
        .update(files)
        .set({ status, mimeDetected: detected ?? null, deletedAt: new Date() }) // 원본은 정리 대상
        .where(eq(files.id, f.id));
    if (!detected || !(IMAGE_MIME_TYPES as readonly string[]).includes(detected))
      return void (await done('failed'));
    const [u] = await tx.select().from(users).where(eq(users.id, p.userId)).for('update');
    if (!u) return;
    const version = u.avatarVersion + 1;
    const prefix = avatarVersionKey(u.id, version);
    try {
      for (const size of AVATAR_SIZES) {
        const out = await sharp(original, { limitInputPixels: MAX_PIXELS })
          .rotate()
          .resize({ width: size, height: size, fit: 'cover', position: 'attention' })
          .webp({ quality: 85 })
          .toBuffer();
        await storage.put(`${prefix}/${size}.webp`, out, 'image/webp');
      }
    } catch {
      return void (await done('failed'));
    }
    const [updated] = await tx
      .update(users)
      .set({ avatarKey: prefix, avatarVersion: version, updatedAt: new Date() })
      .where(and(eq(users.id, u.id), eq(users.avatarVersion, u.avatarVersion)))
      .returning();
    await done('ready');
    if (!updated) return;
    if (u.avatarKey) await storage.delete(AVATAR_SIZES.map((s) => `${u.avatarKey}/${s}.webp`));
    await emitUserUpdated(tx, events, updated);
  };
}

/** workspace_icon.process 작업 페이로드 (job.workspaceId가 워크스페이스) */
export interface WorkspaceIconProcessJob {
  fileId: string;
}

export const workspaceIconVersionKey = (wid: string, version: number) =>
  `ws/${wid}/icon/v${version}`;

/** WS-05 Worker: 이미지인지 확인 → 정사각형 32/72/192 webp(EXIF 제거) → workspaces.icon_key·icon_version → workspace.updated */
export function processWorkspaceIcon(storage: StorageProvider): JobHandler {
  return async (tx, events, job) => {
    const wid = job.workspaceId;
    if (!wid) return;
    const p = job.payload as WorkspaceIconProcessJob;
    const [f] = await tx
      .select()
      .from(files)
      .where(
        and(
          eq(files.workspaceId, wid),
          eq(files.id, p.fileId),
          eq(files.purpose, 'workspace_icon'),
        ),
      )
      .for('update');
    if (!f || f.deletedAt || f.status !== 'processing') return;
    const stored = await storage.head(f.storageKey);
    if (!stored || stored.size !== f.size) {
      await tx
        .update(files)
        .set({ status: 'failed', deletedAt: new Date() })
        .where(eq(files.id, f.id));
      return;
    }
    const original = await storage.get(f.storageKey, {
      maxBytes: LIMITS.workspaceIconMaxSizeMb * 1024 * 1024,
    });
    const detected = (await fileTypeFromBuffer(original.subarray(0, 4100)))?.mime;
    const done = (status: 'ready' | 'failed') =>
      tx
        .update(files)
        .set({ status, mimeDetected: detected ?? null, deletedAt: new Date() }) // 원본은 정리 대상
        .where(eq(files.id, f.id));
    if (!detected || !(IMAGE_MIME_TYPES as readonly string[]).includes(detected))
      return void (await done('failed'));
    const [w] = await tx.select().from(workspaces).where(eq(workspaces.id, wid)).for('update');
    if (!w) return;
    const version = w.iconVersion + 1;
    const prefix = workspaceIconVersionKey(wid, version);
    try {
      for (const size of AVATAR_SIZES) {
        const out = await sharp(original, { limitInputPixels: MAX_PIXELS })
          .rotate()
          .resize({ width: size, height: size, fit: 'cover', position: 'attention' })
          .webp({ quality: 85 })
          .toBuffer();
        await storage.put(`${prefix}/${size}.webp`, out, 'image/webp');
      }
    } catch {
      return void (await done('failed'));
    }
    const [updated] = await tx
      .update(workspaces)
      .set({ iconKey: prefix, iconVersion: version, updatedAt: new Date() })
      .where(and(eq(workspaces.id, wid), eq(workspaces.iconVersion, w.iconVersion)))
      .returning();
    await done('ready');
    if (!updated) return;
    if (w.iconKey) await storage.delete(AVATAR_SIZES.map((s) => `${w.iconKey}/${s}.webp`));
    events.emit(
      wid,
      'workspace.updated',
      { kind: 'workspace' },
      {
        workspace: toWorkspaceInfoDto(updated),
      },
    );
  };
}
