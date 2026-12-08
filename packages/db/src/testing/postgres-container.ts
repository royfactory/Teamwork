import { fileURLToPath } from 'node:url';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { createPool } from '../client.js';

// 통합 테스트용 PostgreSQL 17 + pg_bigm. infra/postgres/Dockerfile을 그대로 빌드해서 쓴다 (레이어 캐시로 두 번째부터 빠르다).
const DOCKERFILE_DIR = fileURLToPath(new URL('../../../../infra/postgres', import.meta.url));
const IMAGE = 'sae-a-weave/postgres:17-bigm-test';

export async function startPostgres(): Promise<{ container: StartedTestContainer; url: string }> {
  await GenericContainer.fromDockerfile(DOCKERFILE_DIR).build(IMAGE, { deleteOnExit: false });
  const container = await new GenericContainer(IMAGE)
    .withEnvironment({ POSTGRES_USER: 'weave', POSTGRES_PASSWORD: 'weave', POSTGRES_DB: 'weave' })
    .withExposedPorts(5432)
    .withTmpFs({ '/var/lib/postgresql/data': 'rw' })
    .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
    .start();
  const url = `postgres://weave:weave@${container.getHost()}:${container.getMappedPort(5432)}/weave`;
  return { container, url };
}

export { createPool };
