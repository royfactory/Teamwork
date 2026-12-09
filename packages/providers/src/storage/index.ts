import { createS3StorageProvider } from './s3.js';

// StorageProvider (04 §9, 02 §5). 개발: SeaweedFS(S3 호환), 운영: S3 또는 사내 스토리지 (추후)
// 인터페이스에는 AWS SDK 타입을 드러내지 않는다

export interface UploadUrl {
  url: string;
  /** 업로드할 때 그대로 붙여야 하는 헤더 (서명에 들어간다) */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface DownloadUrlOptions {
  ttlSec: number;
  /** 다운로드 파일명 (Content-Disposition) */
  filename?: string;
  /** true면 inline, 아니면 attachment */
  inline?: boolean;
  /** 응답 Content-Type을 이 값으로 덮어쓴다 (판별한 실제 형식) */
  contentType?: string;
  /**
   * 서명 시각을 이 시각으로 고정한다. 같은 시각·같은 키면 같은 URL이 나와서 브라우저 캐시를 다시 쓸 수 있다
   * (썸네일: 1시간 단위로 내림)
   */
  signedAt?: Date;
}

export interface StorageProvider {
  readonly driver: StorageDriver;
  /**
   * Presigned PUT. Content-Type·Content-Length가 서명에 들어간다(브라우저는 Content-Length를 자동으로 붙인다).
   * URL은 만료 전까지 다시 쓸 수 있으므로, 서버는 완료 시 업로드 키를 불변 키로 복사하고 업로드 키를 지운다
   */
  createUploadUrl(key: string, mime: string, size: number, ttlSec: number): Promise<UploadUrl>;
  createDownloadUrl(key: string, opts: DownloadUrlOptions): Promise<string>;
  head(key: string): Promise<{ size: number; contentType: string | undefined } | null>;
  /** [start, end] (end 포함) 바이트 */
  getRange(key: string, start: number, end: number): Promise<Buffer>;
  /** 전체 읽기. maxBytes를 넘으면 읽다가 멈추고 오류 (메모리 보호) */
  get(key: string, opts?: { maxBytes?: number }): Promise<Buffer>;
  /** 서버 안에서 복사 (업로드 키 → 불변 키) */
  copy(srcKey: string, dstKey: string): Promise<void>;
  put(key: string, body: Buffer, mime: string): Promise<void>;
  /** 없는 키는 무시한다 */
  delete(keys: string[]): Promise<void>;
  /** 개발·테스트: 버킷이 없으면 만들고, 브라우저 직접 업로드용 CORS를 건다 */
  ensureBucket(corsOrigins: string[]): Promise<void>;
}

export type StorageDriver = 's3';

export interface StorageEnv {
  driver: StorageDriver;
  /** 서버가 접속하는 주소 (예: http://localhost:8333) */
  endpoint: string;
  /** 브라우저가 접속하는 주소 (서명 URL의 호스트). 없으면 endpoint */
  publicEndpoint?: string | undefined;
  region?: string | undefined;
  bucket: string;
  accessKey: string;
  secretKey: string;
  /** SeaweedFS·MinIO 등은 path-style (기본 true) */
  forcePathStyle?: boolean | undefined;
}

export function createStorageProvider(env: StorageEnv): StorageProvider {
  switch (env.driver) {
    case 's3':
      return createS3StorageProvider(env);
  }
}

/** Content-Disposition 파일명 (RFC 6266/5987). 따옴표·줄바꿈·경로 문자를 없앤다 */
export function contentDisposition(kind: 'inline' | 'attachment', filename?: string): string {
  if (!filename) return kind;
  const safe = filename.replace(/[\r\n"\\/]/g, '_');
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}
