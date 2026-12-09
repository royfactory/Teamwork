import { afterAll, beforeAll } from 'vitest';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { storageProviderContract } from './contract.js';
import { createS3StorageProvider } from './s3.js';
import type { StorageProvider } from './index.js';

// infra/docker-compose.yml과 같은 SeaweedFS 이미지로 S3 구현체를 검증한다
export const SEAWEEDFS_IMAGE = 'chrislusf/seaweedfs:4.57';
const S3_CONFIG = JSON.stringify({
  identities: [
    {
      name: 'test',
      credentials: [{ accessKey: 'test-key', secretKey: 'test-secret' }],
      actions: ['Admin', 'Read', 'Write', 'List', 'Tagging'],
    },
  ],
});

let container: StartedTestContainer;
let provider: StorageProvider;
beforeAll(async () => {
  container = await new GenericContainer(SEAWEEDFS_IMAGE)
    .withCopyContentToContainer([{ content: S3_CONFIG, target: '/etc/seaweedfs/s3.json' }])
    .withCommand([
      'server',
      '-dir=/data',
      '-s3',
      '-s3.port=8333',
      '-s3.config=/etc/seaweedfs/s3.json',
      '-ip.bind=0.0.0.0',
    ])
    .withExposedPorts(8333)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();
  const endpoint = `http://${container.getHost()}:${container.getMappedPort(8333)}`;
  provider = createS3StorageProvider({
    driver: 's3',
    endpoint,
    bucket: 'contract',
    accessKey: 'test-key',
    secretKey: 'test-secret',
  });
  // S3 게이트웨이가 준비될 때까지 버킷 만들기를 다시 시도한다
  for (let i = 0; ; i++) {
    try {
      await provider.ensureBucket(['http://localhost:5173']);
      break;
    } catch (err) {
      if (i > 60) throw err;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}, 180_000);
afterAll(async () => container?.stop());

storageProviderContract('s3 (SeaweedFS)', async () => provider);
