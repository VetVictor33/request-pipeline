# ADR 0015: Versioned migrations and schema compatibility

- **Status:** accepted
- **Date:** 2026-12-13

## Context

Migrations already exist ([ADR 0003](0003-database-access-and-migrations.md)). With several services
and rolling deploys, old and new code run against the same schema at the same time, so how a schema
changes matters as much as the change itself.

## Decision

- **Versions are the file prefix** (`0001_`, `0002_`, …). `node-pg-migrate` applies them in order,
  records each in `pgmigrations`, and refuses to run if an applied file is missing or out of order.
  Applied files are never edited; a fix is a new version.
- **Every migration has a working `Down`.** A test reverts all versions and applies them again, so
  the down sections cannot rot. `migrate()` takes `direction` and `count` for that.
- **Expand, then contract.** A migration must work with the code currently deployed:
  1. **Expand:** add tables, nullable columns, or columns with a default; old code ignores them.
     Deploy the migration, then the code that uses it.
  2. **Contract:** drop or rename only in a later release, once no deployed code reads the old shape.

  Version 0003 is an expand: new tables, a nullable `failure_reason`, and `outbox_events.source`
  with a default, so the API from the previous release keeps inserting events unchanged. A test
  applies 0003 on top of data written at version 0002.

- **Migrations run before the new code**, as a one-off step of the deploy (locally:
  `npm run db:migrate`).

## Consequences

- Renames and type changes take two releases.
- Rollback of code does not need rollback of the schema; `Down` is for development and emergencies.
