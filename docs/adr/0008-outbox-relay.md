# ADR 0008: Outbox relay

- **Status:** accepted
- **Date:** 2026-12-11

## Context

The API writes events to `outbox_events` in the request's transaction ([ADR 0005](0005-idempotency-and-transactional-outbox.md)).
Something must move them to the broker without losing or blocking them.

## Decision

- **A polling relay** (`apps/relay`). Each iteration, in one transaction:
  1. locks up to `RELAY_BATCH_SIZE` unpublished events, oldest first, with
     `FOR UPDATE SKIP LOCKED`;
  2. publishes them as CloudEvents and waits for the broker's confirms;
  3. sets `published_at` and commits.

  A failed publish rolls back, so the events stay pending. A crash after the confirm and before the
  commit republishes the batch: a duplicate, never a loss. `SKIP LOCKED` lets several relays run in
  parallel without waiting on or double-sending each other's rows.

- When a batch is not full, the relay sleeps `RELAY_POLL_INTERVAL_MS` (200 ms) before polling again.
- **Custom code, deliberately:** there is no maintained Node outbox library. The alternative is
  change data capture with Debezium, which needs a Java service and Postgres logical replication;
  too heavy at this stage. Postgres `LISTEN/NOTIFY` could cut the polling delay later if needed.

## Consequences

- End-to-end latency includes up to one poll interval.
- Published rows stay in the table; a retention job comes with Phase 5.
- Events are published roughly in creation order, but parallel relays and workers do not guarantee
  ordering (see [ADR 0011](0011-message-ordering.md)).
