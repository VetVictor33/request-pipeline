import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fastify, type FastifyInstance } from 'fastify';
import { z } from 'zod';

// Simulates the external payout provider (a bank or payment processor) the worker's saga calls.
// It is not part of the system: it exists so the saga can run locally and in tests against a real
// HTTP service, including its failure modes.

const orderSchema = z.object({
  amount: z.int().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  destination: z.string().min(1),
});

type Order = z.infer<typeof orderSchema>;

type Decision =
  | { readonly status: 'accepted'; readonly reference: string }
  | { readonly status: 'rejected'; readonly reason: string };

export interface ProviderOptions {
  readonly logLevel: string;
  /**
   * Share of calls (0 to 1) that fail with 503 after the decision was made and stored, as if the
   * response were lost on the way back. The caller cannot tell whether it was paid; retrying with
   * the same idempotency key returns the stored decision.
   */
  readonly failureRate: number;
  /** Added to every call, to make timeouts and in-flight work observable. */
  readonly latencyMs: number;
  readonly random?: () => number;
}

/** Destinations containing this word are rejected, so tests can trigger the compensation. */
const REJECT_MARKER = 'reject';

export function buildProviderApp(options: ProviderOptions): FastifyInstance {
  const { failureRate, latencyMs, random = Math.random } = options;
  const app = fastify({ logger: { level: options.logLevel } });
  // Idempotency: the first decision per key, kept in memory (lost on restart; fine for a simulator).
  const decisions = new Map<string, { order: Order; decision: Decision }>();

  app.get('/health', () => ({ status: 'ok' }));

  app.post('/payouts', async (request, reply) => {
    const key = request.headers['idempotency-key'];
    const order = orderSchema.safeParse(request.body);
    if (typeof key !== 'string' || key === '' || !order.success) {
      return reply.code(400).send({ error: 'Idempotency-Key header and a valid order required' });
    }
    if (latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, latencyMs));
    }

    let stored = decisions.get(key);
    if (stored && !isDeepStrictEqual(stored.order, order.data)) {
      return reply.code(422).send({ error: 'Idempotency-Key reused with a different order' });
    }
    if (!stored) {
      const decision: Decision = order.data.destination.toLowerCase().includes(REJECT_MARKER)
        ? { status: 'rejected', reason: 'destination_blocked' }
        : { status: 'accepted', reference: `po_${randomUUID()}` };
      stored = { order: order.data, decision };
      decisions.set(key, stored);
      request.log.info({ key, ...decision }, 'payout decided');
    }

    if (random() < failureRate) {
      request.log.warn({ key }, 'simulated failure after deciding');
      return reply.code(503).send({ error: 'Simulated failure' });
    }
    return stored.decision;
  });

  return app;
}
