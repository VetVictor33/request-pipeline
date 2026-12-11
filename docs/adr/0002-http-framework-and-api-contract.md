# ADR 0002: HTTP framework and API contract

- **Status:** accepted
- **Date:** 2026-12-10

## Context

The ingestion API needs request validation, an OpenAPI contract and consistent errors. NestJS was
considered as the framework.

## Decision

- **Fastify, not NestJS.** The project practices ports and adapters with explicit wiring in a
  composition root (`apps/api/src/compose.ts`). NestJS's DI container, modules and decorators would
  hide that wiring, and three of the four services (relay, worker, notifier) are not HTTP servers.
  NestJS also needs legacy decorators and `emitDecoratorMetadata`, which clash with the ESM +
  `isolatedModules` toolchain from [ADR 0001](0001-monorepo-and-tooling.md).
- **Zod schemas are the single source of the contract.** `fastify-type-provider-zod` uses them to
  validate requests, serialize responses and type handlers; `@fastify/swagger` generates the OpenAPI
  3.1 document from them, served at `GET /openapi.json`. There is no hand-written spec to drift.
- **Errors use RFC 9457 problem details** (`application/problem+json`), except the OAuth2 token
  endpoint, which uses the RFC 6749 error format that OAuth2 clients expect.

## Consequences

- Adding or changing an endpoint means changing its Zod schema; the contract follows.
- If NestJS experience becomes a goal, it fits better in a new, separate service than here.
