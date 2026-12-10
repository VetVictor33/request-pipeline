import formbody from '@fastify/formbody';
import swagger from '@fastify/swagger';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { GetRequestStatus } from '../../../application/get-request-status.js';
import type { IssueToken } from '../../../application/issue-token.js';
import type { CapacityProbe, RateLimiter, TokenService } from '../../../application/ports.js';
import type { SubmitRequest } from '../../../application/submit-request.js';
import { errorHandler } from './error-handler.js';
import { authenticate, backpressure, rateLimit } from './hooks.js';
import { problem, sendProblem } from './problem.js';
import { requestRoutes } from './request-routes.js';
import { tokenRoutes } from './token-routes.js';

export interface HttpDependencies {
  readonly submitRequest: SubmitRequest;
  readonly getRequestStatus: GetRequestStatus;
  readonly issueToken: IssueToken;
  readonly tokens: TokenService;
  readonly rateLimiter: RateLimiter;
  readonly capacity: CapacityProbe;
}

export interface HttpOptions {
  readonly logLevel: string;
  readonly bodyLimitBytes: number;
}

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

  app.get('/health', { schema: { hide: true } }, () => ({ status: 'ok' }));
  app.get('/openapi.json', { schema: { hide: true } }, () => app.swagger());

  await app.register(async (scope) => {
    scope.addHook('onRequest', backpressure(deps.capacity));
    await scope.register(tokenRoutes(deps.issueToken));
    await scope.register(async (protectedScope) => {
      protectedScope.addHook('onRequest', authenticate(deps.tokens));
      protectedScope.addHook('onRequest', rateLimit(deps.rateLimiter));
      await protectedScope.register(requestRoutes(deps.submitRequest, deps.getRequestStatus));
    });
  });

  return app;
}
