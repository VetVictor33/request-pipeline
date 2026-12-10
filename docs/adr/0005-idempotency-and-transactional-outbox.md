# ADR 0005: Idempotency and transactional outbox

- **Status:** accepted
- **Date:** 2026-12-10

## Context

Clients retry on timeouts, so the same request can arrive more than once, possibly concurrently. An
accepted request must never be lost before the broker gets it, and must never be processed twice.

## Decision

`POST /requests` requires an `Idempotency-Key` header. In **one transaction**, the API:

1. claims the key with `INSERT ... ON CONFLICT DO NOTHING` on `(client_id, key)`, storing a SHA-256
   hash of the canonical request body and the `202` response body;
2. inserts the request;
3. inserts a `request.received` event in `outbox_events` (published by the relay in Phase 2).

If the key already exists, nothing is written: the same body gets the stored response replayed
(`Idempotent-Replayed: true`), a different body gets `422`.

A concurrent request with the same key blocks on the unique index until the first transaction
finishes, then sees the committed key and replays it (or claims the key if the first rolled back). So
there is no visible "in progress" state and no `409` response is needed.

## Consequences

- A request is either fully accepted (request, event and key) or not stored at all.
- Keys are scoped per client and kept forever for now; a retention policy comes with Phase 5.
- The outbox table has no "published" marker yet: how the relay tracks progress is decided in Phase 2.
