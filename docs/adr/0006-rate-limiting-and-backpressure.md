# ADR 0006: Rate limiting and backpressure

- **Status:** accepted
- **Date:** 2026-12-10

## Context

The API must protect itself and the database from bursts, both from a single client and in total.

## Decision

- **Per-client rate limiting with a token bucket in Redis,** evaluated atomically by a Lua script
  that uses the Redis clock, so every API instance shares the same limits. Over the limit, the API
  answers `429` with `Retry-After`. Capacity and refill rate come from `RATE_LIMIT_CAPACITY` and
  `RATE_LIMIT_REFILL_PER_SECOND`.
- **The limiter fails open:** if Redis is unreachable, requests are let through and a warning is
  logged. Accepting requests matters more than enforcing quotas, and the backpressure below still
  protects the database.
- **Backpressure with `503` and `Retry-After`,** checked before authentication and body parsing:
  - when more than `DB_POOL_MAX_WAITING` callers are queued for a database connection;
  - when no connection is obtained within `DB_CONNECTION_TIMEOUT_MS` (database down or saturated).

## Consequences

- Load shedding happens early and cheaply, before any work is done.
- Backpressure on outbox backlog needs the relay, so it moves to Phase 2.
