import { type DynamicModule, Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import type { Config } from './config.js';
import type { Connections } from './common/infra/connections.js';
import { createPush, createStorage } from './common/infra/providers.js';
import { CONFIG, CONNECTIONS, DB, PUSH, STORAGE, VERSION } from './common/infra/tokens.js';
import { AuthGuard } from './common/auth/auth.guard.js';
import { ErrorFilter } from './common/errors/error.filter.js';
import { Publisher } from './realtime/publisher/publisher.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { DomainModule } from './modules/domain.module.js';
import { HealthModule } from './modules/health/health.module.js';

@Global()
@Module({})
export class AppModule {
  static register(config: Config, connections: Connections, version: string): DynamicModule {
    return {
      module: AppModule,
      imports: [HealthModule, AuthModule, DomainModule],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: CONNECTIONS, useValue: connections },
        { provide: DB, useValue: connections.db },
        { provide: VERSION, useValue: version },
        { provide: STORAGE, useValue: createStorage(config) },
        { provide: PUSH, useValue: createPush(config) },
        Publisher,
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_FILTER, useClass: ErrorFilter },
      ],
      exports: [CONFIG, CONNECTIONS, DB, VERSION, STORAGE, PUSH, Publisher],
    };
  }
}
