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

- No identity provider to run locally. The `TokenService` port allows moving to an external provider
  or to asymmetric keys (needed once other services must verify tokens) without touching use cases.
- Token revocation, secret rotation and brute-force protection on the token endpoint are not covered
  yet; they belong to Phase 7 (security).
