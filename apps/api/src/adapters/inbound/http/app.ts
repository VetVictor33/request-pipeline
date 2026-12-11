import formbody from '@fastify/formbody';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import underPressure from '@fastify/under-pressure';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Redis } from 'ioredis';
import type { GetRequestStatus } from '../../../application/get-request-status.js';
import type { IssueToken } from '../../../application/issue-token.js';
import type { CapacityProbe, TokenService } from '../../../application/ports.js';
import type { SubmitRequest } from '../../../application/submit-request.js';
import { errorHandler } from './error-handler.js';
import { authenticate, backpressure } from './hooks.js';
import { problem, sendProblem } from './problem.js';
import { requestRoutes } from './request-routes.js';
import { tokenRoutes } from './token-routes.js';

export interface HttpDependencies {
  readonly submitRequest: SubmitRequest;
  readonly getRequestStatus: GetRequestStatus;
  readonly issueToken: IssueToken;
  readonly tokens: TokenService;
  /** Overload of shared resources (database pool); applies to every route except /health. */
  readonly capacity: CapacityProbe;
  /** Overload of the pipeline behind the API (outbox backlog); applies only to new submissions. */
  readonly ingestionCapacity: CapacityProbe;
  /** Shared rate limit counters. Without it, counters are in memory (single instance only). */
  readonly rateLimitRedis?: Redis;
}

export interface HttpOptions {
  readonly logLevel: string;
  readonly bodyLimitBytes: number;
  readonly rateLimit: { readonly max: number; readonly windowMs: number };
  /** Thresholds for `@fastify/under-pressure`; 0 disables a check. */
  readonly pressure: {
    readonly maxEventLoopDelayMs: number;
    readonly maxEventLoopUtilization: number;
  };
}

const RETRY_AFTER_UNDER_PRESSURE_SECONDS = 1;

export async function buildHttpApp(
  deps: HttpDependencies,
  options: HttpOptions,
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: options.logLevel },
    bodyLimit: options.bodyLimitBytes,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler((_request, reply) => sendProblem(reply, problem(404, 'Route not found.')));
  app.decorateRequest('clientId', '');

  // Sheds load with 503 when the process itself is saturated (event loop lag or utilization).
  await app.register(underPressure, {
    maxEventLoopDelay: options.pressure.maxEventLoopDelayMs,
    maxEventLoopUtilization: options.pressure.maxEventLoopUtilization,
    eventLoopUtilizationMode: 'interval',
    pressureHandler: (request, reply, type, value) => {
      request.log.warn({ type, value }, 'under pressure, rejecting request');
      return sendProblem(
        reply.header('retry-after', String(RETRY_AFTER_UNDER_PRESSURE_SECONDS)),
        problem(503, 'The service is overloaded. Retry later.'),
      );
    },
  });
  await app.register(formbody);
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'Request Pipeline API', version: '0.1.0' },
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
    },
    transform: jsonSchemaTransform,
    transformObject: jsonSchemaTransformObject,
  });

  // Liveness must answer even under pressure, so the orchestrator does not kill a busy instance.
  app.get(
    '/health',
    { schema: { hide: true }, config: { pressureHandler: () => undefined } },
    () => ({
      status: 'ok',
    }),
  );
  app.get('/openapi.json', { schema: { hide: true } }, () => app.swagger());

  await app.register(async (scope) => {
    scope.addHook('onRequest', backpressure(deps.capacity));
    await scope.register(tokenRoutes(deps.issueToken));
    await scope.register(async (protectedScope) => {
      protectedScope.addHook('onRequest', authenticate(deps.tokens));
      // Registered after authentication, so limits are per client id. Fails open if Redis is down.
      await protectedScope.register(rateLimit, {
        max: options.rateLimit.max,
        timeWindow: options.rateLimit.windowMs,
        keyGenerator: (request) => request.clientId,
        skipOnError: true,
        ...(deps.rateLimitRedis ? { redis: deps.rateLimitRedis } : {}),
      });
      await protectedScope.register(
        requestRoutes(deps.submitRequest, deps.getRequestStatus, deps.ingestionCapacity),
      );
    });
  });

  return app;
}
