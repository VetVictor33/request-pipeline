# ADR 0007: Message broker and topology

- **Status:** accepted
- **Date:** 2026-12-11

## Context

Accepted requests must reach workers reliably, survive broker restarts and be decoupled from who
consumes them. RabbitMQ runs locally; SQS is the AWS target (Phase 10).

## Decision

- **RabbitMQ 4 through `amqplib` + `amqp-connection-manager`.** `amqplib` is the de facto Node client
  and keeps acks, nacks and prefetch explicit; `amqp-connection-manager` adds reconnection, re-runs
  topology setup on reconnect and supports publisher confirms. `rascal` (retries built in) was
  rejected because its TypeScript types lag many major versions behind.
- **Topology, declared in one place** (`packages/messaging/src/rabbitmq/topology.ts`) and asserted by
  every service on connect, so start-up order does not matter:
  - one durable **topic exchange `events`**; the routing key is the versioned event type
    (`request.received.v1`);
  - one **quorum queue per subscriber** (replicated, durable), bound by pattern
    (`worker.request-received` ← `request.received.*`). A new subscriber (the notifier in Phase 4)
    adds a queue and a binding; producers do not change;
  - an **alternate exchange** `events.unrouted`: an event no queue is bound to lands in a queue
    instead of being silently dropped.
- **Messages are persistent** and published with **publisher confirms**: a publish only succeeds
  once the broker has stored the message.
- **Broker-agnostic ports** (`MessagePublisher`, `MessageConsumer`, `PermanentError`), so an SQS
  adapter can be added in Phase 10 without touching the relay or the worker.

## Consequences

- Delivery is **at least once**: consumers must tolerate duplicates.
- Changing a queue's arguments requires deleting and recreating the queue (RabbitMQ does not alter
  existing queues).
