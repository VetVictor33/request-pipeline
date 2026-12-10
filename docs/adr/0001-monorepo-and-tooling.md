# ADR 0001: Monorepo and tooling

- **Status:** accepted
- **Date:** 2026-12-10

## Context

The system will be split into several services that share domain code. Phase 0 only needs the
workspace and the tooling that keeps code consistent; everything else arrives with the phase that
uses it (see the YAGNI rule in [AGENTS.md](../../AGENTS.md)).

## Decision

- **npm workspaces monorepo.** Shared libraries live in `packages/*` under the `@request-pipeline/*`
  scope; deployable services will live in `apps/*`. npm ships with Node, so there is no extra package
  manager to install.
- **TypeScript strict, ESM, `NodeNext`, project references (`tsc -b`).** ESM is the Node default;
  `NodeNext` makes TypeScript resolve imports exactly like Node does; project references give
  incremental builds and enforce the dependency graph between packages. `npm run build` is also the
  type check. TypeScript stays on 6.0 because `typescript-eslint` does not support 7.x yet.
- **Node.js active LTS (26),** pinned in `.nvmrc` and `engines`.
- **ESLint (flat config, `typescript-eslint` strict type-checked) + Prettier** for linting and
  formatting.
- **Vitest** for tests: native ESM and TypeScript without a separate compile step.
- **commitlint** in a husky `commit-msg` hook to enforce the Conventional Commits rules in
  [AGENTS.md](../../AGENTS.md).

## Consequences

- Each package declares its own dependencies; the root only holds workspace-wide dev tooling.
- Choices for later phases (database access, broker, local infrastructure, integration tests) get
  their own ADRs when they are made.
