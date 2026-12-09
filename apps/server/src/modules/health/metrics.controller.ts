import { Controller, Get, Headers, Inject, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { Config } from '../../config.js';
import { Public } from '../../common/auth/decorators.js';
import { notFound } from '../../common/errors/domain-error.js';
import { CONFIG } from '../../common/infra/tokens.js';
import { METRICS_CONTENT_TYPE, metricsAuthorized, registry } from '../../common/metrics/metrics.js';

/**
 * GET /api/v1/metrics (09 §5) — Prometheus 수집용. 로그인 세션이 아니라 `Authorization: Bearer <WEAVE_METRICS_TOKEN>`으로만
 * 연다. 토큰이 없거나 틀리면, 또는 토큰을 설정하지 않았으면 404 (있는지도 숨긴다, ADM-03 방식).
 * 리버스 프록시에서도 외부 경로로 내보내지 않는다(09 §5)
 */
@Controller('metrics')
export class MetricsController {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  @Public()
  @Get()
  async get(
    @Headers('authorization') auth: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    if (!metricsAuthorized(auth, this.config.WEAVE_METRICS_TOKEN)) throw notFound();
    reply.header('content-type', METRICS_CONTENT_TYPE);
    return registry.render();
  }
}
