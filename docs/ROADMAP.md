# Roadmap

Check an item off in the same PR that delivers it.

## Phase 0 — Foundation

- [x] Monorepo, linter, formatter, strict TypeScript
- [x] CI: build, tests and dependency scanning
- [x] `docs/adr/` folder for architecture decision records

## Phase 1 — Ingestion API

- [x] Docker Compose for local dependencies (PostgreSQL, Redis)
- [x] OpenAPI contract and schema validation (Zod)
- [x] Authentication (OAuth2 client credentials / JWT)
- [x] Idempotency via `Idempotency-Key`, with stored response
- [x] Transactional outbox
- [x] Rate limiting and backpressure (`429` / `503`)

## Phase 2 — Messaging

- [x] Outbox relay → broker
- [x] Backpressure on outbox backlog (`503`)
- [x] Workers with manual ack and prefetch
- [x] Retry with exponential backoff and jitter
- [x] DLQ and reprocessing tool
- [x] Ordering guarantees where needed (partition key)
- [x] Message schema versioning

## Phase 3 — Transactional processing

- [x] Transactions and isolation levels, with concurrency tests
- [x] Optimistic and pessimistic locking
- [x] Idempotent consumer (inbox table)
- [x] Saga with compensation for operations spanning multiple services
- [x] Versioned migrations

## Phase 4 — Client notification

- [ ] Webhook with HMAC signature and timestamp (replay protection)
- [ ] Dedicated retries and DLQ
- [ ] Status endpoint as a fallback

## Phase 5 — Logs and audit

- [ ] Structured (JSON) logs with `correlationId`
- [ ] Dedicated log database: errors, masked payloads and stack traces
- [ ] Append-only, tamper-evident audit trail (hash chain)
- [ ] PII masking in logs and retention policy
- [ ] Retention jobs for published outbox events and processed inbox messages

## Phase 6 — Observability

- [ ] Distributed tracing (OpenTelemetry) from API to webhook
- [ ] RED/USE metrics, queue depth and consumer lag
- [ ] Grafana dashboards
- [ ] SLOs (availability, end-to-end p99 latency) and alerts

## Phase 7 — Security

- [ ] Client authentication through an identity provider (Keycloak locally, Cognito on AWS), replacing the API's own token endpoint
- [ ] TLS everywhere and mTLS between services
- [ ] Encryption at rest (KMS) and field-level encryption for sensitive data
- [ ] Secrets in Secrets Manager (nothing in code or `.env`)
- [ ] Least privilege (IAM, per-service database users)
- [ ] OWASP API Top 10 hardening, SAST/DAST and image scanning
- [ ] LGPD requirements: data minimization, retention and anonymization

## Phase 8 — Load and performance

- [ ] k6 scenarios: load, stress, spike and soak
- [ ] Throughput and latency baseline (p50/p95/p99)
- [ ] Find and fix bottlenecks (connection pool, indexes, prefetch)
- [ ] Results report in `docs/benchmarks/`

## Phase 9 — Resilience

- [ ] Dockerfiles and app services in Docker Compose
- [ ] Saga timeout: query the provider, then capture or compensate payouts stuck in `reserved`
- [ ] Circuit breaker, timeouts and bulkhead
- [ ] Chaos tests: kill worker, broker and database mid-processing
- [ ] Prove that no request is lost and none is duplicated
- [ ] Graceful shutdown

## Phase 10 — Cloud (AWS + Terraform)

- [ ] Terraform modules: VPC, ECS Fargate, RDS Multi-AZ, SQS, ElastiCache, KMS and Secrets Manager
- [ ] Remote state and `dev`/`prod` environments
- [ ] Autoscaling on queue depth
- [ ] Deploy pipeline with approval and rollback
- [ ] Load tests in the cloud environment and cost analysis

## Phase 11 — Control panel

- [ ] Web dashboard app to inspect and operate the whole system
- [ ] System health: status of every service and dependency
- [ ] Usage: requests per client, status breakdown, rate-limit and backpressure hits
- [ ] Request explorer: follow one request through every step by `correlationId`
- [ ] Queues and DLQ: depth, consumer lag and reprocessing
- [ ] Trigger k6 load tests and compare results
- [ ] Access control for the dashboard itself

## Project done criteria

- Zero lost and zero duplicated requests under load and chaos
- Every error traceable from request to log through the same `correlationId`
- No sensitive data in plain text in logs, queues or backups
- Whole infra reproducible with `docker compose up` (local) and `terraform apply` (AWS)
