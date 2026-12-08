import { Controller, Get, Inject, Res } from '@nestjs/common';
import { Public } from '../../common/auth/decorators.js';
import type { FastifyReply } from 'fastify';
import type { HealthResponse } from '@weave/shared';
import { CONNECTIONS, VERSION } from '../../common/infra/tokens.js';
import type { Connections } from '../../common/infra/connections.js';
import { dependencyChecks, runHealthChecks } from './health.js';

@Controller('health')
export class HealthController {
  constructor(
    @Inject(CONNECTIONS) private readonly conn: Connections,
    @Inject(VERSION) private readonly version: string,
  ) {}

  @Public()
  @Get()
  async get(@Res({ passthrough: true }) reply: FastifyReply): Promise<HealthResponse> {
    const result = await runHealthChecks('api', this.version, dependencyChecks(this.conn));
    if (result.status !== 'ok') reply.status(503);
    return result;
  }
}
