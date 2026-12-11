# ADR 0006: Rate limiting and backpressure

- **Status:** accepted
- **Date:** 2026-12-10

## Context

The API must protect itself and the database from bursts, both from a single client and in total.
Established Fastify plugins cover both concerns, so no custom implementation is written.

## Decision

- **Per-client rate limiting with `@fastify/rate-limit`,** storing counters in Redis so every API
  instance shares the same limits (the plugin updates them atomically with a Lua script). It runs
  after authentication and is keyed by client id. Over the limit, the API answers `429` with
  `Retry-After` and `x-ratelimit-*` headers. Limits come from `RATE_LIMIT_MAX` per
  `RATE_LIMIT_WINDOW_MS`. The plugin uses a fixed window, so a client can briefly reach twice the
  rate across a window boundary; that is acceptable here.
- **The limiter fails open** (`skipOnError`): if Redis is unreachable, requests are let through.
  Accepting requests matters more than enforcing quotas, and backpressure still protects the system.
- **Backpressure with `503` and `Retry-After`** from two sources:
  - **Process saturation,** with `@fastify/under-pressure`: event-loop delay above
    `PRESSURE_MAX_EVENT_LOOP_DELAY_MS` or event-loop utilization above
    `PRESSURE_MAX_EVENT_LOOP_UTILIZATION`. `/health` is exempt, so a busy instance is not killed by
    its orchestrator.
  - **Database saturation,** which the plugin cannot see: more than `DB_POOL_MAX_WAITING` callers
    queued for a connection, or no connection within `DB_CONNECTION_TIMEOUT_MS`.

## Consequences

- Load is shed early and cheaply, before authentication and body parsing for database saturation.
- Thresholds are initial guesses, to be tuned with the load tests of Phase 8.
- **Outbox backlog:** when `OUTBOX_MAX_BACKLOG` events wait to be published (relay or broker
  down), new `POST /requests` get `503`. Other routes keep working. The count is sampled every
  `OUTBOX_BACKLOG_SAMPLE_MS` and capped at the threshold, so the query stays cheap.
