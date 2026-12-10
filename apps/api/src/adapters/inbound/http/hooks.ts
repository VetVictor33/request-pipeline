import type { FastifyReply, FastifyRequest } from 'fastify';
import type { CapacityProbe, RateLimiter, TokenService } from '../../../application/ports.js';
import { problem, sendProblem } from './problem.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the authentication hook on protected routes. */
    clientId: string;
  }
}

const RETRY_AFTER_OVERLOADED_SECONDS = 1;

/** Sheds load with 503 before any work is done when the service is saturated. */
export function backpressure(capacity: CapacityProbe) {
  return async (_request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (capacity.isOverloaded()) {
      await sendProblem(
        reply.header('retry-after', String(RETRY_AFTER_OVERLOADED_SECONDS)),
        problem(503, 'The service is overloaded. Retry later.'),
      );
    }
  };
}

export function authenticate(tokens: TokenService) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const [scheme, token] = request.headers.authorization?.split(' ') ?? [];
    const clientId =
      scheme?.toLowerCase() === 'bearer' && token ? await tokens.verify(token) : undefined;
    if (!clientId) {
      await sendProblem(
        reply.header('www-authenticate', 'Bearer error="invalid_token"'),
        problem(401, 'A valid bearer access token is required.'),
      );
      return;
    }
    request.clientId = clientId;
  };
}

/** Per-client rate limit. Fails open: if the limiter is down, requests are let through and logged. */
export function rateLimit(limiter: RateLimiter) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    let decision;
    try {
      decision = await limiter.consume(request.clientId);
    } catch (error) {
      request.log.warn({ err: error }, 'rate limiter unavailable, allowing request');
      return;
    }
    if (!decision.allowed) {
      await sendProblem(
        reply.header('retry-after', String(Math.max(1, decision.retryAfterSeconds))),
        problem(429, 'Rate limit exceeded.'),
      );
    }
  };
}
