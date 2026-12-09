import 'reflect-metadata';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from '../app.module.js';
import type { Config } from '../config.js';
import { loggableError } from '../common/errors/loggable.js';
import { redactUrl } from '../common/infra/logger.js';
import { createStorage, storageCorsOrigins } from '../common/infra/providers.js';
import { configureAvatarUrls } from '../modules/users/avatar-url.js';
import type { RoleContext } from './context.js';

/** 홉 수는 "가장 가까운 n개 홉을 신뢰"하는 함수로 바꾼다 (Nest 어댑터 타입이 숫자를 받지 않는다) */
function toTrustProxy(v: Config['WEAVE_TRUST_PROXY']) {
  return typeof v === 'number' ? (_addr: string, hop: number) => hop < v : v;
}

/** API 앱 생성 (실행과 통합 테스트가 같이 쓴다) */
export async function createApiApp({ config, connections, version, logger }: RoleContext) {
  configureAvatarUrls(config.WEAVE_PUBLIC_API_URL, config.WEAVE_JWT_SECRET);
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(config, connections, version),
    new FastifyAdapter({
      loggerInstance: logger,
      // X-Forwarded-For는 설정한 프록시에서 온 것만 믿는다 (기본 false: IP Rate limit 우회 방지)
      trustProxy: toTrustProxy(config.WEAVE_TRUST_PROXY),
      bodyLimit: 1_048_576,
      // 기본 요청 로그는 URL을 그대로 남긴다(초대 토큰 노출). 아래 훅에서 지운 URL로 직접 남긴다
      disableRequestLogging: true,
    }),
    { logger: false },
  );
  const fastify = app.getHttpAdapter().getInstance();
  fastify.addHook('onRequest', (req, _reply, done) => {
    req.log.info(
      { req: { method: req.method, url: redactUrl(req.url), remoteAddress: req.ip } },
      'incoming request',
    );
    done();
  });
  fastify.addHook('onResponse', (req, reply, done) => {
    req.log.info(
      {
        res: { statusCode: reply.statusCode },
        url: redactUrl(req.url),
        responseTime: reply.elapsedTime,
      },
      'request completed',
    );
    done();
  });
  await app.register(cookie);
  // API는 JSON만 돌려주므로 CSP는 모두 막는다. HSTS는 운영(HTTPS)에서만
  await app.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-site' },
    // ADM-04 HSTS: 1년 + 하위 도메인 (웹 문서와 같은 값, @weave/shared HSTS_VALUE). 운영(HTTPS)에서만
    hsts:
      config.NODE_ENV === 'production' ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'no-referrer' },
  });
  // ADM-04 API 응답(개인 데이터 JSON)은 브라우저·프록시 캐시에 남기지 않는다. 이미지 경로는 직접 cache-control을 정한다
  fastify.addHook('onSend', (_req, reply, payload, done) => {
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
    done(null, payload);
  });
  app.setGlobalPrefix('api/v1');
  app.enableCors({
    origin: [config.WEAVE_WEB_ORIGIN, ...config.WEAVE_EXTRA_WEB_ORIGINS],
    credentials: true,
  });
  return app;
}

export async function startApi(ctx: RoleContext) {
  // 개발: 버킷과 브라우저 직접 업로드용 CORS를 맞춘다 (운영은 스토리지 쪽 설정으로)
  if (ctx.config.NODE_ENV !== 'production')
    await createStorage(ctx.config)
      .ensureBucket(storageCorsOrigins(ctx.config))
      .catch((err: unknown) =>
        ctx.logger.warn({ err: loggableError(err) }, 'storage bucket/cors setup skipped'),
      );
  const app = await createApiApp(ctx);
  app.enableShutdownHooks();
  await app.listen(ctx.config.WEAVE_API_PORT, '0.0.0.0');
  ctx.logger.info({ port: ctx.config.WEAVE_API_PORT }, 'api listening');
  return () => app.close();
}
