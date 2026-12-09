import {
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { contentDisposition, type StorageEnv, type StorageProvider } from './index.js';

/** 응답 본문을 읽는다. maxBytes를 넘으면 그 자리에서 멈춘다 (큰 객체를 통째로 메모리에 올리지 않게) */
const bodyToBuffer = async (body: unknown, maxBytes = Infinity): Promise<Buffer> => {
  const b = body as (AsyncIterable<Uint8Array> & { destroy?: () => void }) | undefined;
  if (!b || typeof b[Symbol.asyncIterator] !== 'function') return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of b) {
    n += c.length;
    if (n > maxBytes) {
      b.destroy?.();
      throw new Error(`object larger than ${maxBytes} bytes`);
    }
    chunks.push(Buffer.from(c));
  }
  return Buffer.concat(chunks);
};

const isNotFound = (err: unknown) => {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === 'NotFound' || e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404;
};

export function createS3StorageProvider(env: StorageEnv): StorageProvider {
  const common = {
    region: env.region ?? 'us-east-1',
    credentials: { accessKeyId: env.accessKey, secretAccessKey: env.secretKey },
    forcePathStyle: env.forcePathStyle ?? true,
    // SDK 기본값(요청 체크섬)은 S3 호환 스토리지·Presigned URL과 맞지 않는 경우가 있어 필요할 때만 쓴다
    requestChecksumCalculation: 'WHEN_REQUIRED' as const,
    responseChecksumValidation: 'WHEN_REQUIRED' as const,
  };
  const s3 = new S3Client({ ...common, endpoint: env.endpoint });
  // 서명 URL은 브라우저가 접속하는 주소로 만든다 (호스트가 서명에 들어간다)
  const signer = new S3Client({ ...common, endpoint: env.publicEndpoint ?? env.endpoint });
  const Bucket = env.bucket;

  return {
    driver: 's3',
    async createUploadUrl(key, mime, size, ttlSec) {
      const url = await getSignedUrl(
        signer,
        new PutObjectCommand({ Bucket, Key: key, ContentType: mime, ContentLength: size }),
        {
          expiresIn: ttlSec,
          // content-type·content-length를 서명 헤더로 남긴다 (브라우저는 Content-Length를 자동으로 붙인다)
          unhoistableHeaders: new Set(['content-type', 'content-length']),
          signableHeaders: new Set(['content-type', 'content-length']),
        },
      );
      return {
        url,
        headers: { 'Content-Type': mime },
        expiresAt: new Date(Date.now() + ttlSec * 1000),
      };
    },
    async createDownloadUrl(key, opts) {
      return getSignedUrl(
        signer,
        new GetObjectCommand({
          Bucket,
          Key: key,
          ResponseContentDisposition: contentDisposition(
            opts.inline ? 'inline' : 'attachment',
            opts.filename,
          ),
          ...(opts.contentType ? { ResponseContentType: opts.contentType } : {}),
        }),
        { expiresIn: opts.ttlSec, ...(opts.signedAt ? { signingDate: opts.signedAt } : {}) },
      );
    },
    async head(key) {
      try {
        const r = await s3.send(new HeadObjectCommand({ Bucket, Key: key }));
        return { size: Number(r.ContentLength ?? 0), contentType: r.ContentType };
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
    },
    async getRange(key, start, end) {
      const r = await s3.send(
        new GetObjectCommand({ Bucket, Key: key, Range: `bytes=${start}-${end}` }),
      );
      return bodyToBuffer(r.Body);
    },
    async get(key, opts) {
      const r = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
      const max = opts?.maxBytes ?? Infinity;
      if (Number(r.ContentLength ?? 0) > max) {
        (r.Body as { destroy?: () => void } | undefined)?.destroy?.();
        throw new Error(`object larger than ${max} bytes`);
      }
      return bodyToBuffer(r.Body, max);
    },
    async copy(srcKey, dstKey) {
      await s3.send(
        new CopyObjectCommand({
          Bucket,
          Key: dstKey,
          CopySource: `${Bucket}/${srcKey.split('/').map(encodeURIComponent).join('/')}`,
        }),
      );
    },
    async put(key, body, mime) {
      await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: mime }));
    },
    async delete(keys) {
      for (let i = 0; i < keys.length; i += 1000) {
        const chunk = keys.slice(i, i + 1000);
        if (chunk.length === 0) continue;
        await s3.send(
          new DeleteObjectsCommand({
            Bucket,
            Delete: { Objects: chunk.map((Key) => ({ Key })), Quiet: true },
          }),
        );
      }
    },
    async ensureBucket(corsOrigins) {
      try {
        await s3.send(new HeadBucketCommand({ Bucket }));
      } catch (err) {
        if (!isNotFound(err) && (err as { name?: string }).name !== 'NoSuchBucket') throw err;
        await s3.send(new CreateBucketCommand({ Bucket }));
      }
      if (corsOrigins.length === 0) return;
      try {
        await s3.send(
          new PutBucketCorsCommand({
            Bucket,
            CORSConfiguration: {
              CORSRules: [
                {
                  AllowedOrigins: corsOrigins,
                  AllowedMethods: ['PUT', 'GET', 'HEAD'],
                  AllowedHeaders: ['*'],
                  ExposeHeaders: ['ETag'],
                  MaxAgeSeconds: 3600,
                },
              ],
            },
          }),
        );
      } catch {
        /* CORS 설정을 지원하지 않는 스토리지면 운영 설정으로 맞춘다 */
      }
    },
  };
}
