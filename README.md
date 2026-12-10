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

## O que este projeto pratica

Mensageria e filas · idempotência · transações e concorrência · saga · versionamento de schema · modelagem de banco · sistemas distribuídos · observabilidade · segurança e LGPD · testes de carga · engenharia de caos · AWS com Terraform

## Status

Em planejamento. Fases, progresso e critérios de pronto ficam em [docs/ROADMAP.md](docs/ROADMAP.md).

## Documentação

- [docs/ROADMAP.md](docs/ROADMAP.md): plano e progresso
- [AGENTS.md](AGENTS.md): workflow de contribuição (branches, commits, arquitetura)
- `docs/adr/`: decisões de arquitetura (a partir da Fase 0)
