# ADR 0004: Client authentication

- **Status:** accepted
- **Date:** 2026-12-10

## Context

API clients are other systems, so the OAuth2 client credentials grant fits. The options were running
an identity provider (e.g. Keycloak) or having the API issue tokens itself.

## Decision

- **The API is its own authorization server** for now: `POST /oauth/token` implements the client
  credentials grant (RFC 6749 section 4.4). Client credentials are accepted through HTTP Basic or the
  form body. Clients are registered with `npm run client:create -w @request-pipeline/api -- <name>`,
  which prints the secret once.
- **Secrets are stored as scrypt hashes** (`node:crypto`, no extra dependency). Unknown client ids are
  checked against a dummy hash so response time does not reveal which ids exist.
- **Access tokens are short-lived JWTs (HS256, `jose`)** with the client id as subject; the lifetime
  is `TOKEN_TTL_SECONDS` (15 minutes by default). Every request scopes data to that client.

## Consequences

- No identity provider to run locally, and Phase 1 stays small. The trade-off is that a hand-built
  authorization server lives in the codebase until Phase 7.
- In Phase 7, client authentication moves to an identity provider (Keycloak locally, Cognito on
  AWS), and the API only verifies tokens with its public keys. The `TokenService` port keeps that
  change out of the use cases; the token endpoint, `clients` table and CLI are then removed.
- Token revocation, secret rotation and brute-force protection on the token endpoint are not covered
  until then.
