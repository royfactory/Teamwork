import 'reflect-metadata';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from '../app.module.js';
import type { Config } from '../config.js';
import { loggableError } from '../common/errors/loggable.js';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { redactUrl } from '../common/infra/logger.js';
import {
  pickRequestId,
  runWithRequestContext,
  type RequestContext,
} from '../common/infra/request-context.js';
import { httpDuration, httpRequests } from '../common/metrics/metrics.js';
import { lifecycle } from '../common/infra/lifecycle.js';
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
      // 09 §4.1 요청 ID: 신뢰하는 프록시 뒤(WEAVE_TRUST_PROXY)에서만 프록시가 준 X-Request-Id(형식 검사)를 이어 쓴다.
      // 그 밖에는 언제나 서버가 만든다(클라이언트가 로그·감사 로그의 요청 ID를 고를 수 없게). 로그에는 mixin이 붙인다
      genReqId: (raw: { headers: IncomingMessage['headers'] }) =>
        config.WEAVE_TRUST_PROXY === false
          ? randomUUID()
          : pickRequestId(raw.headers['x-request-id'], randomUUID),
      // 요청 로거에 reqId를 따로 묶지 않는다 (mixin의 requestId와 중복)
      childLoggerFactory: (parent, _bindings, opts) => parent.child({}, opts),
      // 종료 중(app.close) 새 요청은 503, 처리 중인 요청은 끝까지 (09 §3)
      return503OnClosing: true,
    }),
    { logger: false },
  );
  const fastify = app.getHttpAdapter().getInstance();
  const contexts = new WeakMap<object, RequestContext>();
  // 09 §4.1 요청 문맥: 이 훅 뒤의 모든 처리(가드·서비스·필터)가 같은 문맥 안에서 돈다
  fastify.addHook('onRequest', (req, reply, done) => {
    const ctx: RequestContext = { requestId: String(req.id), ip: req.ip };
    contexts.set(req, ctx);
    reply.header('x-request-id', ctx.requestId);
    runWithRequestContext(ctx, done);
  });
  fastify.addHook('onRequest', (req, _reply, done) => {
    req.log.info(
      { req: { method: req.method, url: redactUrl(req.url), remoteAddress: req.ip } },
      'incoming request',
    );
    done();
  });
  fastify.addHook('onResponse', (req, reply, done) => {
    // 09 §5 HTTP 메트릭: 경로는 템플릿(:wid)으로 묶는다 (값마다 시계열이 생기지 않게)
    const route = req.routeOptions.url ?? 'unmatched';
    httpRequests.inc({ method: req.method, route, status: reply.statusCode });
    httpDuration.observe({ method: req.method, route }, reply.elapsedTime / 1000);
    const log = () =>
      req.log.info(
        {
          res: { statusCode: reply.statusCode },
          url: redactUrl(req.url),
          responseTime: reply.elapsedTime,
        },
        'request completed',
      );
    // 응답 완료 콜백은 요청 문맥 밖에서 불릴 수 있어 다시 들어간다
    const ctx = contexts.get(req);
    if (ctx) runWithRequestContext(ctx, log);
    else log();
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
  // 09 §3 종료 중(draining·close)에는 응답마다 Connection: close를 붙인다. 처리 중이던 keep-alive 연결이
  // 응답 뒤 유휴로 남으면 server.close()가 keepAliveTimeout(72초)까지 끝나지 않기 때문이다
  let closing = false;
  fastify.addHook('preClose', (done) => {
    closing = true;
    done();
  });
  // ADM-04 API 응답(개인 데이터 JSON)은 브라우저·프록시 캐시에 남기지 않는다. 이미지 경로는 직접 cache-control을 정한다
  fastify.addHook('onSend', (_req, reply, payload, done) => {
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
    if (closing || lifecycle.draining) reply.header('connection', 'close');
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
  // 종료 신호는 main.ts 한 곳에서 처리한다 (enableShutdownHooks를 쓰면 Nest가 따로 신호를 받아 순서가 꼬인다)
  await app.listen(ctx.config.WEAVE_API_PORT, '0.0.0.0');
  ctx.logger.info({ port: ctx.config.WEAVE_API_PORT }, 'api listening');
  // 09 §3 api 종료: 새 연결을 받지 않고(503), 처리 중인 요청이 끝나면 닫는다. keep-alive 유휴 연결은 바로 닫는다
  return () => app.close();
}
