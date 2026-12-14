# Request Processing System

Case study: a distributed system that receives a high volume of requests, queues them, processes each one in a transaction and notifies the client of the result.

The requests are **payouts**: a client asks to send money from one of its accounts to an external destination, through a payout provider.

## Requirements that drive the architecture

| #   | Requirement                         | Architectural consequence                                                                                                                     |
| --- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Distributed**                     | Independent, stateless services, scaled horizontally and connected through messaging                                                          |
| 2   | **Must not fail**                   | No single point of failure: retries, DLQ, circuit breaker, multi-AZ and graceful degradation                                                  |
| 3   | **Every request must be processed** | Persist before ACK, transactional outbox, at-least-once delivery and idempotent consumers                                                     |
| 4   | **Logs record everything**          | Structured logs with correlation ID, dedicated log database and append-only audit trail                                                       |
| 5   | **Sensitive data**                  | Security pillars: confidentiality, integrity, availability, authenticity and non-repudiation. LGPD (Brazilian data protection law) compliance |

## Architecture

```mermaid
flowchart LR
    C[Client] -->|HTTPS + Idempotency-Key| GW[API Gateway / Rate limit]
    GW --> API[Ingestion API]
    API -->|tx: request + outbox| DB[(PostgreSQL)]
    DB --> R[Outbox relay]
    R --> Q[[Broker]]
    Q --> W[Workers]
    W -->|tx: processing| DB
    W -->|Idempotency-Key| P[Payout provider]
    W -->|retries exhausted| DLQ[[DLQ]]
    W --> N[Notifier]
    N -->|HMAC-signed webhook| C
    API & W & N -.-> LOG[(Log database)]
    API & W & N -.-> OBS[OpenTelemetry → Prometheus / Grafana / Tempo / Loki]
```

### Request flow

1. The client sends the request with an `Idempotency-Key`.
2. The API authenticates, validates the schema and writes the request **and** the outbox event **in the same transaction**.
3. The API returns `202 Accepted` with the `requestId` (status available at `GET /requests/{id}`).
4. The relay publishes the outbox event to the broker.
5. The worker consumes it, drops duplicates (inbox/dedup) and processes it as a saga of local transactions: hold the funds, call the payout provider, then capture the funds or release them (compensation). On error a step rolls back and retries with backoff. Once retries are exhausted, the message goes to the DLQ.
6. The notifier informs the client through a signed webhook, with its own retries.
7. Every step emits logs, metrics and a trace linked by the same `correlationId`.

## Stack

- **Language:** TypeScript (Node.js). Possibly a Java/Kotlin worker in a later phase.
- **Database:** PostgreSQL (data) and a separate database for logs and audit.
- **Messaging:** RabbitMQ (local) and Amazon SQS (AWS), behind a common adapter.
- **Cache / locks / rate limiting:** Redis.
- **Observability:** OpenTelemetry, Prometheus, Grafana, Loki and Tempo.
- **Infra:** Docker and Docker Compose (local), Terraform (AWS) and GitHub Actions (CI/CD).
- **Load testing:** k6.

## What this project practices

Messaging and queues · idempotency · transactions and concurrency · sagas · schema versioning · database modeling · distributed systems · observability · security and LGPD · load testing · chaos engineering · AWS with Terraform

## Status

In development. Phases, progress and done criteria live in [docs/ROADMAP.md](docs/ROADMAP.md).

## Running locally

Prerequisites: Node.js (version in [.nvmrc](.nvmrc)) and Docker with Compose v2.

```sh
cp .env.example .env
npm ci
npm run build
npm run compose:up      # PostgreSQL, Redis and RabbitMQ
npm run db:migrate
npm run client:create -w @request-pipeline/api -- "my client"   # prints client id and secret
npm run account:create -w @request-pipeline/worker -- <clientId> BRL 100000   # prints account id
npm start -w @request-pipeline/api      # http://localhost:3000
npm start -w @request-pipeline/relay    # outbox → RabbitMQ
npm start -w @request-pipeline/worker   # RabbitMQ → payout saga
npm start -w @request-pipeline/payout-provider   # simulated external provider, :4000
npm test                # unit, integration and end-to-end tests (need Docker and a build)
```

- API contract: `GET /openapi.json`.
- RabbitMQ management UI: http://localhost:15672 (credentials in `.env`).
- Dead-letter queues, one per worker queue: `npm run dlq -w @request-pipeline/worker -- <queue> list`,
  then `replay --all` or `replay <messageId>`.
- Payout provider failures: set `PROVIDER_FAILURE_RATE` (0 to 1) to make it lose responses and
  watch the worker retry without paying twice.

Other scripts are listed in [package.json](package.json).

## Documentation

- [docs/ROADMAP.md](docs/ROADMAP.md): plan and progress
- [AGENTS.md](AGENTS.md): contribution workflow (branches, commits, architecture)
- [docs/adr/](docs/adr/): architecture decision records
