# ADR 0012: Transactions, isolation level and locking

- **Status:** accepted
- **Date:** 2026-12-13

## Context

Payouts ([ADR 0014](0014-payout-saga.md)) move money. Many payouts can hit the same account at once,
and a message can be delivered twice at the same moment. The balance must never go below zero and
no payout may be applied twice.

## Decision

- **Isolation level: PostgreSQL's default, READ COMMITTED,** for every transaction. Each statement
  sees what was committed before it started. Correctness comes from three explicit tools, each
  chosen for where it fits, instead of from a stricter level:

  | Tool                                         | Where                                  | Why there                                                                                                                                       |
  | -------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
  | **Pessimistic lock** (`SELECT … FOR UPDATE`) | Reserving funds (saga step 1)          | Read the balance, decide in code, then write: the row must not change in between. Hot rows (one account, many payouts) make conflicts frequent. |
  | **Optimistic lock** (`version` column)       | Settling a payout (saga step 2)        | The step waits on an HTTP call between read and write. Holding a row lock and a pooled connection for seconds would stall everyone else.        |
  | **Atomic relative update** (`x = x - $1`)    | Holding, capturing and releasing funds | No decision in code, so no read is needed; the row lock taken by `UPDATE` is enough.                                                            |

- **Constraints as the last line of defense:** `CHECK (balance >= 0)` and
  `CHECK (reserved >= 0 AND reserved <= balance)`. If the code were wrong, the transaction fails
  instead of overdrawing. A test removes `FOR UPDATE` to prove it: concurrent reservations all see
  the same free balance and the constraint rejects the excess.
- **Deadlocks:** a deadlock needs two transactions each waiting for a row the other holds. Every
  transaction locks at most one account, and always the account before the request (step 2 first
  updates its own payout row, which only duplicates of the same message touch). No cycle can form.
- **Optimistic conflict handling:** a version mismatch throws `ConcurrentUpdateError`, a transient
  error. The message is retried, reads the new state and decides again (usually: already settled,
  nothing to do).

### Alternatives

- **REPEATABLE READ / SERIALIZABLE:** PostgreSQL would detect the conflicts itself and abort one
  transaction with a serialization failure (`40001`), which the caller must retry. That is correct
  but turns every contended payout into an abort and a retry, and hides _what_ is protected.
  Explicit locks make the protected rows visible in the SQL.
- **Optimistic locking for the balance too:** under contention on one account most attempts would
  conflict and retry. Pessimistic locking queues them instead.

## Consequences

- Payouts on the same account are serialized while step 1 runs (a few milliseconds); payouts on
  different accounts run in parallel.
- Every new read-decide-write on shared rows must pick one of the tools above; the concurrency tests
  in `apps/worker/src/worker.integration.test.ts` are the pattern to follow.
