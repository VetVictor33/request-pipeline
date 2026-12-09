# Sistema de Processamento de Requisições

Estudo de caso: um sistema distribuído que recebe um grande volume de requisições, enfileira, processa cada uma em transação e avisa o cliente do resultado.

## Requisitos que justificam a arquitetura

| # | Requisito | Consequência na arquitetura |
|---|---|---|
| 1 | **Distribuído** | Serviços independentes e sem estado, escalados horizontalmente e ligados por mensageria |
| 2 | **Não pode falhar** | Sem ponto único de falha: retries, DLQ, circuit breaker, multi-AZ e degradação controlada |
| 3 | **Toda requisição deve ser processada** | Persistência antes do ACK, transactional outbox, entrega at-least-once e consumidores idempotentes |
| 4 | **Os logs registram tudo** | Logs estruturados com correlation ID, banco de logs dedicado e trilha de auditoria append-only |
| 5 | **Dados sensíveis** | Pilares de segurança: confidencialidade, integridade, disponibilidade, autenticidade e não repúdio. Conformidade com a LGPD |

## Arquitetura

```mermaid
flowchart LR
    C[Cliente] -->|HTTPS + Idempotency-Key| GW[API Gateway / Rate limit]
    GW --> API[API de ingestão]
    API -->|tx: request + outbox| DB[(PostgreSQL)]
    DB --> R[Outbox relay]
    R --> Q[[Broker]]
    Q --> W[Workers]
    W -->|tx: processamento| DB
    W -->|falhas esgotadas| DLQ[[DLQ]]
    W --> N[Notificador]
    N -->|Webhook assinado HMAC| C
    API & W & N -.-> LOG[(Banco de logs)]
    API & W & N -.-> OBS[OpenTelemetry → Prometheus / Grafana / Tempo / Loki]
```

### Fluxo de uma requisição
1. O cliente envia a requisição com `Idempotency-Key`.
2. A API autentica, valida o schema e grava a requisição **e** o evento de outbox **na mesma transação**.
3. A API responde `202 Accepted` com o `requestId` (o status pode ser consultado em `GET /requests/{id}`).
4. O relay publica o evento do outbox no broker.
5. O worker consome, descarta duplicadas (inbox/dedup) e processa em transação. Se der erro, faz rollback e retry com backoff. Esgotadas as tentativas, a mensagem vai para a DLQ.
6. O notificador avisa o cliente por um webhook assinado, com retries próprios.
7. Cada etapa gera logs, métricas e um trace ligados pelo mesmo `correlationId`.

## Stack

- **Linguagem:** TypeScript (Node.js). Talvez um worker em Java/Kotlin numa fase posterior.
- **Banco:** PostgreSQL (dados) e um banco separado para logs e auditoria.
- **Mensageria:** RabbitMQ (local) e Amazon SQS (AWS), atrás de um adapter comum.
- **Cache / locks / rate limit:** Redis.
- **Observabilidade:** OpenTelemetry, Prometheus, Grafana, Loki e Tempo.
- **Infra:** Docker e Docker Compose (local), Terraform (AWS) e GitHub Actions (CI/CD).
- **Carga:** k6.

## Roadmap

### Fase 0 — Fundação
- [ ] Monorepo, lint, formatter, TypeScript strict
- [ ] Docker Compose com todos os serviços
- [ ] CI: build, testes e scan de dependências
- [ ] Pasta `docs/adr/` para registrar as decisões de arquitetura

### Fase 1 — API de ingestão
- [ ] Contrato OpenAPI e validação de schema (Zod)
- [ ] Autenticação (OAuth2 client credentials / JWT)
- [ ] Idempotência via `Idempotency-Key`, com resposta armazenada
- [ ] Transactional outbox
- [ ] Rate limiting e backpressure (`429` / `503`)

### Fase 2 — Mensageria
- [ ] Outbox relay → broker
- [ ] Workers com ack manual e prefetch
- [ ] Retry com backoff exponencial e jitter
- [ ] DLQ e ferramenta de reprocessamento
- [ ] Garantia de ordem quando necessária (chave de partição)
- [ ] Versionamento de schema das mensagens

### Fase 3 — Processamento transacional
- [ ] Transações e níveis de isolamento, com testes de concorrência
- [ ] Lock otimista e lock pessimista
- [ ] Consumidor idempotente (tabela inbox)
- [ ] Saga com compensação para operações que envolvem vários serviços
- [ ] Migrations versionadas

### Fase 4 — Notificação ao cliente
- [ ] Webhook com assinatura HMAC e timestamp (proteção contra replay)
- [ ] Retries e DLQ próprios
- [ ] Endpoint de status como alternativa

### Fase 5 — Logs e auditoria
- [ ] Logs estruturados (JSON) com `correlationId`
- [ ] Banco de logs dedicado: erros, payloads mascarados e stack traces
- [ ] Trilha de auditoria append-only, à prova de adulteração (hash encadeado)
- [ ] Mascaramento de PII nos logs e política de retenção

### Fase 6 — Observabilidade
- [ ] Tracing distribuído (OpenTelemetry) da API ao webhook
- [ ] Métricas RED/USE, tamanho da fila e lag de consumo
- [ ] Dashboards no Grafana
- [ ] SLOs (disponibilidade, p99 de latência ponta a ponta) e alertas

### Fase 7 — Segurança
- [ ] TLS em tudo e mTLS entre serviços
- [ ] Criptografia em repouso (KMS) e por campo para dados sensíveis
- [ ] Segredos no Secrets Manager (nada no código ou em `.env`)
- [ ] Menor privilégio (IAM, usuários de banco por serviço)
- [ ] Hardening OWASP API Top 10, SAST/DAST e scan de imagens
- [ ] Requisitos da LGPD: minimização, retenção e anonimização

### Fase 8 — Carga e performance
- [ ] Cenários k6: carga, estresse, pico e soak
- [ ] Baseline de throughput e latência (p50/p95/p99)
- [ ] Identificação e correção de gargalos (pool de conexões, índices, prefetch)
- [ ] Relatório de resultados em `docs/benchmarks/`

### Fase 9 — Resiliência
- [ ] Circuit breaker, timeouts e bulkhead
- [ ] Testes de caos: derrubar worker, broker e banco no meio do processamento
- [ ] Provar que nenhuma requisição se perde e nenhuma é duplicada
- [ ] Graceful shutdown

### Fase 10 — Nuvem (AWS + Terraform)
- [ ] Módulos Terraform: VPC, ECS Fargate, RDS Multi-AZ, SQS, ElastiCache, KMS e Secrets Manager
- [ ] State remoto e ambientes `dev`/`prod`
- [ ] Autoscaling pela profundidade da fila
- [ ] Pipeline de deploy com aprovação e rollback
- [ ] Testes de carga no ambiente cloud e análise de custo

## Critérios de pronto

- Zero requisições perdidas e zero processadas em duplicidade sob carga e caos
- Todo erro rastreável do request ao log, com o mesmo `correlationId`
- Nenhum dado sensível em texto puro em logs, filas ou backups
- Infra inteira reproduzível com `docker compose up` (local) e `terraform apply` (AWS)
