import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import { DependencyUnavailableError } from '../../../application/errors.js';
import { problem, sendProblem } from './problem.js';

const RETRY_AFTER_UNAVAILABLE_SECONDS = 5;

export function errorHandler(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  if (hasZodFastifySchemaValidationErrors(error)) {
    return sendProblem(
      reply,
      problem(400, 'The request is invalid.', {
        errors: error.validation.map((issue) => ({
          path: `${issue.instancePath || '/'} (${error.validationContext ?? 'request'})`,
          message: issue.message ?? 'invalid',
        })),
      }),
    );
  }
  if (error instanceof DependencyUnavailableError) {
    request.log.warn({ err: error }, 'dependency unavailable');
    return sendProblem(
      reply.header('retry-after', String(RETRY_AFTER_UNAVAILABLE_SECONDS)),
      problem(503, 'A dependency is unavailable. Retry later.'),
    );
  }
  if (error.statusCode !== undefined && error.statusCode >= 400 && error.statusCode < 500) {
    return sendProblem(reply, problem(error.statusCode, error.message));
  }
  request.log.error({ err: error }, 'unhandled error');
  return sendProblem(reply, problem(500));
}
