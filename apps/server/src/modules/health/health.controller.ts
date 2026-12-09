import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { StorageProvider } from '@weave/providers';
import { Public } from '../../common/auth/decorators.js';
import type { FastifyReply } from 'fastify';
import type { HealthResponse } from '@weave/shared';
import { CONNECTIONS, STORAGE, VERSION } from '../../common/infra/tokens.js';
import type { Connections } from '../../common/infra/connections.js';
import { liveness, readinessProbe } from './health.js';

/** 09 §3 헬스체크. 상태만 돌려주고 테넌트 데이터는 없다 */
@Controller('health')
export class HealthController {
  private readonly probe: () => Promise<HealthResponse>;
  constructor(
    @Inject(CONNECTIONS) conn: Connections,
    @Inject(STORAGE) storage: StorageProvider,
    @Inject(VERSION) private readonly version: string,
  ) {
    this.probe = readinessProbe('api', version, conn, storage);
  }

  /** liveness: 프로세스가 살아 있으면 200 (의존성은 보지 않는다) */
  @Public()
  @Get()
  get(): HealthResponse {
    return liveness('api', this.version);
  }

  /** readiness: postgres·redis·storage가 모두 정상이고 종료 중이 아니면 200, 아니면 503 */
  @Public()
  @Get('ready')
  async ready(@Res({ passthrough: true }) reply: FastifyReply): Promise<HealthResponse> {
    const result = await this.probe();
    if (result.status !== 'ok') reply.status(503);
    return result;
  }
}
