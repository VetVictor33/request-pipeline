# Roadmap

Marque o item como concluído no mesmo PR que o entrega.

## Fase 0 — Fundação
- [ ] Monorepo, lint, formatter, TypeScript strict
- [ ] Docker Compose com todos os serviços
- [ ] CI: build, testes e scan de dependências
- [ ] Pasta `docs/adr/` para registrar as decisões de arquitetura

## Fase 1 — API de ingestão
- [ ] Contrato OpenAPI e validação de schema (Zod)
- [ ] Autenticação (OAuth2 client credentials / JWT)
- [ ] Idempotência via `Idempotency-Key`, com resposta armazenada
- [ ] Transactional outbox
- [ ] Rate limiting e backpressure (`429` / `503`)

## Fase 2 — Mensageria
- [ ] Outbox relay → broker
- [ ] Workers com ack manual e prefetch
- [ ] Retry com backoff exponencial e jitter
- [ ] DLQ e ferramenta de reprocessamento
- [ ] Garantia de ordem quando necessária (chave de partição)
- [ ] Versionamento de schema das mensagens

## Fase 3 — Processamento transacional
- [ ] Transações e níveis de isolamento, com testes de concorrência
- [ ] Lock otimista e lock pessimista
- [ ] Consumidor idempotente (tabela inbox)
- [ ] Saga com compensação para operações que envolvem vários serviços
- [ ] Migrations versionadas

## Fase 4 — Notificação ao cliente
- [ ] Webhook com assinatura HMAC e timestamp (proteção contra replay)
- [ ] Retries e DLQ próprios
- [ ] Endpoint de status como alternativa

## Fase 5 — Logs e auditoria
- [ ] Logs estruturados (JSON) com `correlationId`
- [ ] Banco de logs dedicado: erros, payloads mascarados e stack traces
- [ ] Trilha de auditoria append-only, à prova de adulteração (hash encadeado)
- [ ] Mascaramento de PII nos logs e política de retenção

## Fase 6 — Observabilidade
- [ ] Tracing distribuído (OpenTelemetry) da API ao webhook
- [ ] Métricas RED/USE, tamanho da fila e lag de consumo
- [ ] Dashboards no Grafana
- [ ] SLOs (disponibilidade, p99 de latência ponta a ponta) e alertas

## Fase 7 — Segurança
- [ ] TLS em tudo e mTLS entre serviços
- [ ] Criptografia em repouso (KMS) e por campo para dados sensíveis
- [ ] Segredos no Secrets Manager (nada no código ou em `.env`)
- [ ] Menor privilégio (IAM, usuários de banco por serviço)
- [ ] Hardening OWASP API Top 10, SAST/DAST e scan de imagens
- [ ] Requisitos da LGPD: minimização, retenção e anonimização

## Fase 8 — Carga e performance
- [ ] Cenários k6: carga, estresse, pico e soak
- [ ] Baseline de throughput e latência (p50/p95/p99)
- [ ] Identificação e correção de gargalos (pool de conexões, índices, prefetch)
- [ ] Relatório de resultados em `docs/benchmarks/`

## Fase 9 — Resiliência
- [ ] Circuit breaker, timeouts e bulkhead
- [ ] Testes de caos: derrubar worker, broker e banco no meio do processamento
- [ ] Provar que nenhuma requisição se perde e nenhuma é duplicada
- [ ] Graceful shutdown

## Fase 10 — Nuvem (AWS + Terraform)
- [ ] Módulos Terraform: VPC, ECS Fargate, RDS Multi-AZ, SQS, ElastiCache, KMS e Secrets Manager
- [ ] State remoto e ambientes `dev`/`prod`
- [ ] Autoscaling pela profundidade da fila
- [ ] Pipeline de deploy com aprovação e rollback
- [ ] Testes de carga no ambiente cloud e análise de custo

## Critérios de pronto do projeto

- Zero requisições perdidas e zero processadas em duplicidade sob carga e caos
- Todo erro rastreável do request ao log, com o mesmo `correlationId`
- Nenhum dado sensível em texto puro em logs, filas ou backups
- Infra inteira reproduzível com `docker compose up` (local) e `terraform apply` (AWS)
