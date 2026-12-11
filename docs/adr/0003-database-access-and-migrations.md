# ADR 0003: Database access and migrations

- **Status:** accepted
- **Date:** 2026-12-10

## Context

Transactions, isolation levels and locking are central to this project, so they must be visible in
the code.

## Decision

- **`pg` with explicit SQL, no ORM or query builder.** Repositories are adapters in each app
  (`apps/*/src/adapters/outbound/postgres/`) and implement the application's ports.
- **`@request-pipeline/database`** holds what every service shares: pool creation, `withTransaction`
  (commit on success, rollback on error, broken connections destroyed instead of reused),
  `withConnection`, and the migrations. `createPool` requires a handler for errors on idle
  connections (e.g. a database restart); without one, Node treats them as unhandled and crashes. A failure to get a connection becomes
  `DatabaseUnavailableError`, which the API maps to `503`.
- **Plain SQL migrations run by `node-pg-migrate`,** one file per migration with `-- Up Migration` and
  `-- Down Migration` sections. They run through `npm run db:migrate` or `migrate()`, which the
  integration tests call against a fresh container.
- **IDs are UUIDv7,** generated in the application (`crypto.randomUUIDv7()`), so they are known before
  the insert and sort by creation time, which keeps primary key indexes compact.

## Consequences

- Every query is reviewable SQL, at the cost of writing row-to-entity mapping by hand.
- Schema changes are always a new migration; applied migrations are never edited.
