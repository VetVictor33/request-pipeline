# ADR 0013: Idempotent consumer (inbox)

- **Status:** accepted
- **Date:** 2026-12-13

## Context

Delivery is at-least-once ([ADR 0007](0007-message-broker.md)): the relay can publish an event twice
and the broker redelivers anything not acked. Some effects are not naturally idempotent: holding
funds (`reserved = reserved + amount`) twice holds twice.

## Decision

- **An inbox table, `inbox_messages (consumer, message_id)`, primary key on both.** A handler whose
  work is one database transaction inserts the message id **first, in that same transaction**, with
  `ON CONFLICT DO NOTHING`:
  - inserted: first time, do the work; the claim commits with the effects or rolls back with them;
  - conflict: already processed, skip and ack.

  A concurrent duplicate waits on the primary key until the first transaction ends, then skips (it
  committed) or proceeds (it rolled back). The same pattern as the idempotency key ([ADR 0005](0005-idempotency-and-transactional-outbox.md)).

- **`consumer` is a stable name of the step (`start-payout`), not the queue.** Two steps receiving
  the same event dedupe independently; renaming the step would reprocess old messages.
- **The message id is the CloudEvent `id`** (the outbox row id), identical on every redelivery and on
  DLQ replays.
- **Only for single-transaction handlers.** Step 2 of the payout saga calls an HTTP service before
  writing; no transaction can span that call. A claim committed before the call would mark the
  message done even if the call then failed, and a claim after the call does not stop the call.
  There, the entity's own state and version protect the write ([ADR 0012](0012-transactions-isolation-and-locking.md)) and the provider's idempotency
  key protects the call ([ADR 0014](0014-payout-saga.md)).

## Consequences

- Handlers do not need to be written idempotently one by one: the claim makes the whole transaction
  run once per message.
- `inbox_messages` grows by one row per processed message. A retention job (rows older than the
  longest possible redelivery, e.g. 7 days) comes with Phase 5 together with the outbox retention.
