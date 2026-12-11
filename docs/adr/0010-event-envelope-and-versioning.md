# ADR 0010: Event envelope and schema versioning

- **Status:** accepted
- **Date:** 2026-12-11

## Context

Producers and consumers deploy independently, so a consumer can receive messages written by an older
or newer producer.

## Decision

- **Every message is a CloudEvents 1.0 envelope** in JSON structured mode
  (`application/cloudevents+json`): `specversion`, `id`, `source`, `type`, `time`,
  `datacontenttype` and `data`. The envelope is validated with Zod; the official SDK was not used
  because it is unmaintained for 18 months and pulls browser polyfills, for a six-field format.
- **The version is part of the type:** `request.received.v1`. The outbox `id` is the event `id`, so
  duplicates of the same event share it.
- **Rules for changing an event:**
  - additive, optional fields keep the version;
  - anything else is a new version (`v2`). Consumers learn the new version first and accept both;
    producers switch afterwards; the old version is removed once no message of it remains.
- **Data schemas live in one catalog** (`packages/messaging/src/events.ts`). A consumer that receives
  a type or version it does not know rejects it as permanent, so it goes to the DLQ instead of
  crashing the consumer or being retried forever.

## Consequences

- Breaking changes need two deployments (consumers, then producers).
- Migration 0002 renamed events written before versioning to `request.received.v1`.
