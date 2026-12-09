import { z } from 'zod';
import { IMAGE_MIME_TYPES, LIMITS } from '../constants/limits.js';

// 파일 업로드·첨부·미리보기 (FILE-01 ~ 06, AUTH-06 아바타). 경로 앞에 /workspaces/:wid 가 붙는다 (아바타는 /me)

/** 05 files.status. pending=업로드 URL 발급됨, processing=업로드 완료·후처리 중, ready, failed(형식 판별·썸네일 실패) */
export const FileStatus = z.enum(['pending', 'processing', 'ready', 'failed']);
export type FileStatus = z.infer<typeof FileStatus>;

/** 05 files.preview_kind. 서버가 실제 형식(mime_detected)으로 정한다 (FILE-06) */
export const PreviewKind = z.enum(['image', 'pdf', 'video', 'none']);
export type PreviewKind = z.infer<typeof PreviewKind>;

/** THUMB_SIZES(constants)와 같은 값. 단위 테스트가 둘이 같은지 확인한다 */
export const FileThumbSize = z.union([z.literal(360), z.literal(720), z.literal(1440)]);

export const FileDto = z.object({
  id: z.uuid(),
  uploaderId: z.uuid(),
  /** 메시지에 붙기 전에는 null */
  channelId: z.uuid().nullable(),
  messageId: z.uuid().nullable(),
  name: z.string(),
  size: z.number().int().nonnegative(),
  /** 서버가 판별한 형식(없으면 클라이언트가 알려준 형식). 표시·아이콘용 */
  mime: z.string(),
  status: FileStatus,
  previewKind: PreviewKind,
  /** FILE-02 이미지 비율을 미리 알고 자리를 잡는다. 처리 전·이미지가 아니면 null */
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  /** 만들어진 썸네일 크기 (긴 변 px). 비어 있으면 원본을 쓰지 말고 아이콘 카드로 보여준다 */
  thumbSizes: z.array(FileThumbSize),
  /** FILE-06 인라인 미리보기 금지(SVG·HTML, 확장자와 실제 형식이 다른 실행 파일 등). 다운로드만 */
  attachmentOnly: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type FileDto = z.infer<typeof FileDto>;

/**
 * POST /files — 업로드 준비 (FILE-01). 크기는 워크스페이스 한도(settings.maxFileSizeMb, 기본 100MB)를 넘으면 413 FILE_TOO_LARGE.
 * 클라이언트도 보내기 전에 같은 한도로 막는다(bootstrap workspace.maxFileSizeMb)
 */
export const PrepareUploadBody = z.object({
  name: z.string().trim().min(1).max(LIMITS.fileNameMaxLength),
  size: z.number().int().positive(),
  /** 브라우저가 알려준 형식. 믿지 않는다 — 서버가 업로드 뒤 실제 형식을 판별한다 (FILE-06) */
  mime: z.string().trim().min(1).max(255),
});
export type PrepareUploadBody = z.infer<typeof PrepareUploadBody>;

/** 스토리지로 직접 보내는 방법 (Presigned PUT, 15분). headers를 그대로 붙여 보낸다 */
export const UploadTarget = z.object({
  method: z.literal('PUT'),
  url: z.url(),
  headers: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
});
export type UploadTarget = z.infer<typeof UploadTarget>;

export const PrepareUploadResponse = z.object({ file: FileDto, upload: UploadTarget });
export type PrepareUploadResponse = z.infer<typeof PrepareUploadResponse>;
// POST /files/:fid/complete → FileDto (status=processing). 객체가 없거나 크기가 다르면 409 FILE_UPLOAD_INCOMPLETE
// GET /files/:fid → FileDto (올린 사람, 또는 붙은 대화방을 읽을 수 있는 사람. 아니면 404)
// DELETE /files/:fid → 204 (올린 사람 또는 관리자. 본문 없는 메시지의 마지막 첨부면 409 FILE_LAST_ATTACHMENT)

/** 서명 URL 종류: 원본 또는 썸네일 */
export const FileVariant = z.enum(['original', 'thumb_360', 'thumb_720', 'thumb_1440']);
export type FileVariant = z.infer<typeof FileVariant>;

/**
 * POST /files/urls — 화면에 보일 파일들의 서명 URL을 한 번에 받는다 (FILE-02/03).
 * `<img>`·다운로드 링크는 Bearer 헤더를 보낼 수 없으므로, API가 권한을 검사한 뒤 짧은 서명 URL을 준다.
 * 원본 5분, 썸네일 1시간 유효(같은 URL을 캐시해서 다시 쓴다). download=true면 Content-Disposition: attachment
 */
export const FileUrlsBody = z.object({
  items: z
    .array(
      z.object({
        fileId: z.uuid(),
        variant: FileVariant,
        download: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(LIMITS.fileUrlsBatchMax),
});
export type FileUrlsBody = z.infer<typeof FileUrlsBody>;

export const FileUrlsResponse = z.object({
  /** 권한이 없거나 아직 없는 변형(썸네일 미생성)은 빠진다 */
  urls: z.array(
    z.object({
      fileId: z.uuid(),
      variant: FileVariant,
      url: z.url(),
      expiresAt: z.iso.datetime(),
    }),
  ),
});
export type FileUrlsResponse = z.infer<typeof FileUrlsResponse>;

/** GET /channels/:cid/files?cursor=&limit= — 대화방 파일 목록, 최신순 (FILE-04). 항목마다 원본 메시지로 이동 */
export const ListChannelFilesQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(LIMITS.channelFilesPageSize),
});
export type ListChannelFilesQuery = z.input<typeof ListChannelFilesQuery>;

export const ListFilesResponse = z.object({
  files: z.array(FileDto),
  nextCursor: z.string().nullable(),
});
export type ListFilesResponse = z.infer<typeof ListFilesResponse>;

// ── 아바타 (AUTH-06) ────────────────────────────────────

/** POST /me/avatar — 아바타 업로드 준비. JPG/PNG/GIF/WebP, 5MB 이하 */
export const PrepareAvatarBody = z.object({
  size: z
    .number()
    .int()
    .positive()
    .max(LIMITS.avatarMaxSizeMb * 1024 * 1024),
  mime: z.enum(IMAGE_MIME_TYPES),
});
export type PrepareAvatarBody = z.infer<typeof PrepareAvatarBody>;

export const PrepareAvatarResponse = z.object({ uploadId: z.uuid(), upload: UploadTarget });
export type PrepareAvatarResponse = z.infer<typeof PrepareAvatarResponse>;

/**
 * POST /me/avatar/complete — 서버가 실제 형식 확인 → 정사각형으로 잘라 32/72/192px 생성(EXIF 제거) → MeDto.
 * 처리는 Worker에서 하므로 응답 직후에는 avatarUrls가 아직 이전 값일 수 있다. 끝나면 user.updated가 온다
 * DELETE /me/avatar → MeDto (아바타 지움) + user.updated
 */
export const CompleteAvatarBody = z.object({ uploadId: z.uuid() });
export type CompleteAvatarBody = z.infer<typeof CompleteAvatarBody>;
