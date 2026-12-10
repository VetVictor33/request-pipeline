# ADR 0001: Monorepo and tooling

- **Status:** accepted
- **Date:** 2026-12-10

## Context

Four services (api, relay, worker, notifier) share the domain model, configuration, database access,
messaging and observability code. The project is a study case, so the tooling should be standard,
small and run entirely through `npm run` scripts.

## Decision

- **npm workspaces monorepo.** `apps/*` hold deployable services, `packages/*` hold shared libraries
  (`@request-pipeline/*`). npm ships with Node, so there is no extra package manager to install.
- **TypeScript strict, ESM, `NodeNext`, project references (`tsc -b`).** ESM is the Node default
  going forward; `NodeNext` makes TypeScript resolve imports exactly like Node does; project references
  give incremental builds and enforce the dependency graph between packages. TypeScript stays on 6.0
  because `typescript-eslint` does not support 7.x yet.
- **Node.js active LTS (26),** pinned in `.nvmrc` and `engines`.
- **PostgreSQL through `pg` with explicit SQL, no ORM.** Transactions, isolation levels and locking
  are the point of the project, so they must be visible in code. Migrations are plain SQL files run by
  `node-pg-migrate`.
- **RabbitMQ locally, SQS on AWS, behind one broker port** in `@request-pipeline/messaging`. Services
  depend on the port; adapters are swapped by configuration. Locally SQS is emulated by LocalStack,
  pinned to 4.14, the last release that runs without an auth token.
- **Vitest** for tests: native ESM and TypeScript without a separate compile step.
- **Testcontainers** for integration tests against real PostgreSQL and RabbitMQ instead of mocks.
- **ESLint (flat config, `typescript-eslint` strict type-checked) + Prettier,** and **commitlint** in a
  husky `commit-msg` hook to enforce the Conventional Commits rules in [AGENTS.md](../../AGENTS.md).
- **Docker Compose** runs only infrastructure dependencies for now; observability services come with
  Phase 6.

## Consequences

- Shared packages must be built before apps that import them run or type-check. `typecheck` is
  therefore `tsc -b` too: project references cannot type-check with `--noEmit` until the referenced
  packages have emitted their declarations. Builds are incremental, so the cost is small.
- Every package declares its own dependencies; the root only holds workspace-wide dev tooling.
- Moving to SQS or another broker means writing a new adapter, not changing services.
