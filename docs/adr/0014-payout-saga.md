# ADR 0014: Payout saga with compensation

- **Status:** accepted
- **Date:** 2026-12-13

## Context

The pipeline needs real work to process. A **payout** (send money from a client's account to an
external destination) touches two systems: our ledger in PostgreSQL and an external payout provider
over HTTP. No transaction can span both, yet the result must be all or nothing: the money leaves the
account if and only if the provider paid.

## Decision

- **Request type `payout`.** The API validates its payload (`accountId`, `amount` in minor units,
  `currency`, `destination`) with a per-type schema from `@request-pipeline/domain`, so invalid
  requests get `400` instead of failing later. Business rules (account ownership, currency, funds)
  are checked by the worker, because they depend on data that changes.
- **A saga of local transactions, orchestrated by the worker, one message per step:**

  | Step                         | Trigger               | Work                                                                                                                                                            |
  | ---------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | 1. Reserve (`StartPayout`)   | `request.received.v1` | One transaction: inbox claim, lock account, check funds, hold them, create the `payouts` row (`reserved`), request → `processing`, outbox `payout.reserved.v1`. |
  | 2. Execute (`ExecutePayout`) | `payout.reserved.v1`  | Call the provider with the request id as `Idempotency-Key`, then one transaction: settle the payout with a version check.                                       |
  | 3a. Capture                  | provider accepted     | Same transaction: funds leave the account, payout → `completed`, request → `completed`.                                                                         |
  | 3b. **Compensate**           | provider rejected     | Same transaction: hold released, payout → `compensated`, request → `failed` (`rejected_by_provider`).                                                           |

  Holding before paying is what makes compensation possible: until the provider answers, the money
  is still in the account, only unavailable.

- **Each step has its own queue** (`worker.request-received`, `worker.payout-reserved`), so slow or
  failing provider calls retry and dead-letter without holding back reservations.
- **The provider call is made safe by idempotency:** a timeout or lost response leaves the outcome
  unknown, so it is retried with the same key and the provider returns its original decision.
  `4xx` answers (other than `408`, `425`, `429`) mean a malformed order: a bug, sent to the DLQ.
- **Orchestration over choreography:** one component (the worker) owns the saga's state in
  `payouts.state` and decides the next step. With choreography each service would react to the
  others' events and the flow would only exist implicitly; with two systems that buys nothing.
- **`apps/payout-provider` simulates the provider:** decisions stored per idempotency key, rejection
  of destinations containing `reject`, and `PROVIDER_FAILURE_RATE` to lose responses after
  deciding. It is a stand-in for a third party, not part of the system.

## Consequences

- A payout whose step 2 exhausts its retries stays `reserved` (funds held) in the
  `worker.payout-reserved` DLQ until an operator replays it. A saga timeout that compensates
  automatically, and asks the provider for the status first, belongs to Phase 9 (resilience).
- Failed requests carry a `failureReason` (`GET /requests/{id}`); notifying the client comes in
  Phase 4.
- Accounts are opened with `npm run account:create` (initial balance), standing in for deposits.
