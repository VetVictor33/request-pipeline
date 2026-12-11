# ADR 0009: Retries with backoff and dead-letter queue

- **Status:** accepted
- **Date:** 2026-12-11

## Context

Consumers fail for transient reasons (database timeout) and permanent ones (invalid message).
Immediate redelivery hammers a struggling dependency; endless retries block the queue.

## Decision

- **Manual acks after the work is committed,** with a **prefetch** (`WORKER_PREFETCH`) limiting how
  many unacknowledged messages a consumer holds.
- **Transient failures are retried with exponential backoff and jitter** through retry queues:
  `<queue>.retry.1..N`, quorum queues nobody consumes. The consumer republishes the failed message to
  the next retry queue with a per-message expiration of the delay ±`WORKER_RETRY_JITTER`, then acks
  the original. When the expiration passes, RabbitMQ dead-letters the message back to the main queue.
  Delays come from `WORKER_RETRY_DELAYS_MS` (1 s, 5 s, 25 s by default). RabbitMQ has no built-in delayed delivery, and the delayed-message plugin keeps delayed messages on a single node without replication.
- **The DLQ** (`<queue>.dlq`) receives messages whose retries ran out, permanent failures
  (`PermanentError`: unknown event type or version, invalid data, missing request) and messages that
  are not valid CloudEvents. Headers record the retry count, the last error and when it failed.
- **Poison messages** that crash the consumer before it can ack are dead-lettered by RabbitMQ after 5
  deliveries (quorum queue `x-delivery-limit`).
- All dead-lettering uses the at-least-once strategy, so no message is lost in transit.
- **Reprocessing tool:** `npm run dlq -w @request-pipeline/worker -- list | replay --all | replay <id>...`
  inspects the DLQ and sends messages back with a fresh retry budget.

## Consequences

- A message can be delivered more than once (retries, crashes): handlers must be idempotent.
- Per-message expirations only fire at the head of a queue, so a message can wait slightly longer
  than its delay behind one with a longer jittered delay; acceptable for backoff.
