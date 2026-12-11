# ADR 0011: Message ordering

- **Status:** accepted
- **Date:** 2026-12-11

## Context

With several relays and workers, and with retries, messages are processed out of order. Ordering
matters only when two messages concern the same entity and the second depends on the first.

## Decision

**No ordering guarantee for now.** Every request is independent, and a request's own events happen
one after another (it is received, then later completed), so no flow depends on order.

If a flow ever needs it, the approach is **partitioning by key**: a consistent-hash exchange routes
messages with the same key (e.g. client id) to the same partition queue, each consumed by a single
active consumer. Retries must then hold the partition instead of moving the message aside, since
sending it to a retry queue would let later messages overtake it.

## Consequences

- Full parallelism: any worker can process any message.
- Adding ordering later costs parallelism (bounded by the number of partitions), and one stuck
  message blocks its whole partition.
