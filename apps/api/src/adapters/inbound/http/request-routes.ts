import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import type { GetRequestStatus } from '../../../application/get-request-status.js';
import type { CapacityProbe } from '../../../application/ports.js';
import type { SubmitRequest } from '../../../application/submit-request.js';
import { backpressure } from './hooks.js';
import { problem, sendProblem } from './problem.js';
import {
  acceptedResponse,
  problemSchema,
  requestIdParams,
  requestStatusResponse,
  submitRequestBody,
  submitRequestHeaders,
} from './schemas.js';

const security = [{ bearerAuth: [] }];

export function requestRoutes(
  submitRequest: SubmitRequest,
  getRequestStatus: GetRequestStatus,
  ingestionCapacity: CapacityProbe,
): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    app.post(
      '/requests',
      {
        onRequest: backpressure(ingestionCapacity),
        schema: {
          summary: 'Submit a request for asynchronous processing',
          tags: ['requests'],
          security,
          headers: submitRequestHeaders,
          body: submitRequestBody,
          response: {
            202: acceptedResponse,
            400: problemSchema,
            401: problemSchema,
            422: problemSchema,
            429: problemSchema,
            503: problemSchema,
          },
        },
      },
      async (request, reply) => {
        const result = await submitRequest.execute({
          clientId: request.clientId,
          idempotencyKey: request.headers['idempotency-key'],
          ...request.body,
        });
        if (result.outcome === 'key-reused') {
          return sendProblem(
            reply,
            problem(422, 'This Idempotency-Key was already used with a different request.'),
          );
        }
        if (result.outcome === 'replayed') {
          reply.header('idempotent-replayed', 'true');
        }
        const body = result.response;
        return reply.code(202).header('location', `/requests/${body.requestId}`).send(body);
      },
    );

    app.get(
      '/requests/:id',
      {
        schema: {
          summary: 'Get the status of a request',
          tags: ['requests'],
          security,
          params: requestIdParams,
          response: {
            200: requestStatusResponse,
            401: problemSchema,
            404: problemSchema,
            429: problemSchema,
            503: problemSchema,
          },
        },
      },
      async (request, reply) => {
        const found = await getRequestStatus.execute(request.params.id, request.clientId);
        if (!found) {
          return sendProblem(reply, problem(404, 'Request not found.'));
        }
        return {
          requestId: found.id,
          type: found.type,
          status: found.status,
          ...(found.failureReason && { failureReason: found.failureReason }),
          createdAt: found.createdAt.toISOString(),
          updatedAt: found.updatedAt.toISOString(),
        };
      },
    );
    done();
  };
}
