import {
  createPushProvider,
  createStorageProvider,
  DEFAULT_PUSH_HOSTS,
  type PushProvider,
  type StorageProvider,
} from '@weave/providers';
import type { Config } from '../../config.js';

/** 환경변수로 Provider 구현체를 고른다 (02 §5). 비즈니스 로직은 인터페이스만 안다 */
export function createStorage(config: Config): StorageProvider {
  return createStorageProvider({
    driver: config.WEAVE_STORAGE_DRIVER,
    endpoint: config.WEAVE_S3_ENDPOINT,
    publicEndpoint: config.WEAVE_S3_PUBLIC_ENDPOINT,
    region: config.WEAVE_S3_REGION,
    bucket: config.WEAVE_S3_BUCKET,
    accessKey: config.WEAVE_S3_ACCESS_KEY,
    secretKey: config.WEAVE_S3_SECRET_KEY,
  });
}

export function createPush(config: Config): PushProvider {
  return createPushProvider({
    driver: config.WEAVE_PUSH_DRIVER,
    vapidPublicKey: config.WEAVE_PUSH_VAPID_PUBLIC_KEY,
    vapidPrivateKey: config.WEAVE_PUSH_VAPID_PRIVATE_KEY,
    vapidSubject: config.WEAVE_PUSH_VAPID_SUBJECT,
    allowedHosts: config.WEAVE_PUSH_ALLOWED_HOSTS.length
      ? config.WEAVE_PUSH_ALLOWED_HOSTS
      : DEFAULT_PUSH_HOSTS,
    timeoutMs: 5_000,
  });
}

/** 브라우저가 직접 올리고 받는 스토리지에 걸 CORS origin */
export const storageCorsOrigins = (config: Config) => [
  config.WEAVE_WEB_ORIGIN,
  ...config.WEAVE_EXTRA_WEB_ORIGINS,
];
