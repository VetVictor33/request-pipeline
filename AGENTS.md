# AGENTS.md

Regras de trabalho para pessoas e agentes de IA neste repositório. Contexto do projeto: [README](README.md). Plano e progresso: [docs/ROADMAP.md](docs/ROADMAP.md).

## Branches

- Uma branch por feature, criada a partir da `main` atualizada.
- Nome: `<tipo>/<descricao-curta>`, usando os tipos de commit abaixo. Exemplo: `feat/idempotency-key`.
- Nunca commitar direto na `main`. Tudo entra por Pull Request.
- Uma feature por PR. Se o escopo crescer, abra outra branch.

## Commits — Conventional Commits

Formato: `<tipo>(<escopo opcional>): <descrição>`

- **Tipos:** `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`.
- **Descrição:** em português, no imperativo, minúscula, sem ponto final e com até 72 caracteres. Exemplo: `feat(api): adiciona validação de Idempotency-Key`.
- **Breaking change:** `!` depois do tipo (`feat(api)!: ...`) e rodapé `BREAKING CHANGE: <detalhe>`.
- Commits pequenos e atômicos: cada um compila e passa nos testes.

## Arquitetura — SOLID

- **S:** cada módulo ou classe tem um único motivo para mudar.
- **O:** estenda por novas implementações, não editando código estável.
- **L:** qualquer implementação de uma interface pode substituir outra sem quebrar quem a usa (ex.: `RabbitMqBroker` e `SqsBroker`).
- **I:** interfaces pequenas e específicas. Nada de interfaces "faz-tudo".
- **D:** o domínio depende de abstrações (ports). Infra (banco, broker, HTTP) implementa essas abstrações como adapters e é injetada. O domínio nunca importa infra.

Decisões de arquitetura relevantes viram um ADR em `docs/adr/`.

## Dependências

- Toda dependência é declarada no `package.json` do pacote que a usa: `dependencies` para runtime, `devDependencies` para o resto.
- Nada instalado globalmente. Ferramentas (lint, test, migrations, k6 etc.) rodam por scripts `npm run`.
- O lockfile é commitado. Toda nova dependência é justificada no PR.

## Documentação — sem redundância

Cada informação vive em um único lugar. Nos outros, use um link.

| Arquivo | Conteúdo |
|---|---|
| `README.md` | Apresentação: o que é, por quê, arquitetura e stack |
| `docs/ROADMAP.md` | Fases, itens e critérios de pronto |
| `docs/adr/` | Decisões de arquitetura e o motivo de cada uma |
| `AGENTS.md` | Regras de workflow |
| `CLAUDE.md` | Só importa o `AGENTS.md`, para o Claude Code ler as regras |

- Antes de criar um `.md`, confira se o assunto já tem lugar. Se tiver, edite o existente.
- A documentação é atualizada no mesmo PR da mudança que a afeta.

## Antes de abrir o PR

- Lint, testes e build passando.
- Item correspondente marcado em `docs/ROADMAP.md`.
- Descrição do PR: o que muda, por quê e como foi testado.
