# AGENTS.md

Working rules for people and AI agents in this repository. Project context: [README](README.md). Plan and progress: [docs/ROADMAP.md](docs/ROADMAP.md).

## Language

Everything in English: code, comments, docs, commits, branches and PRs.

## Branches

- One branch per roadmap phase, created from an up-to-date `main`.
- Name: `<type>/<short-description>`, using the commit types below. Example: `feat/idempotency-key`.
- Never commit directly to `main`. Everything goes through a Pull Request.
- One PR per phase of [docs/ROADMAP.md](docs/ROADMAP.md), always targeting `main`. No stacked PRs.

## Commits — Conventional Commits

Format: `<type>(<optional scope>): <description>`

- **Types:** `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`.
- **Description:** imperative mood, lowercase, no trailing period, up to 72 characters. Example: `feat(api): add Idempotency-Key validation`.
- **Breaking change:** `!` after the type (`feat(api)!: ...`) and a `BREAKING CHANGE: <details>` footer.
- Small, atomic commits: each one builds and passes the tests.

## Architecture — SOLID

- **S:** each module or class has a single reason to change.
- **O:** extend through new implementations, not by editing stable code.
- **L:** any implementation of an interface can replace another without breaking its callers (e.g. `RabbitMqBroker` and `SqsBroker`).
- **I:** small, focused interfaces. No do-everything interfaces.
- **D:** the domain depends on abstractions (ports). Infra (database, broker, HTTP) implements them as adapters and is injected. The domain never imports infra.

Significant architecture decisions become an ADR in `docs/adr/`.

## Dependencies

- Every dependency is declared in the `package.json` of the package that uses it: `dependencies` for runtime, `devDependencies` for everything else.
- Nothing installed globally. Tools (lint, test, migrations, k6, etc.) run through `npm run` scripts.
- YAGNI: a dependency, package, app, folder or Compose service is added in the PR that first uses it. No empty placeholders.
- The lockfile is committed. Every new dependency is justified in the PR.

## Documentation — no redundancy

Each piece of information lives in exactly one place. Everywhere else, link to it.

| File              | Content                                                  |
| ----------------- | -------------------------------------------------------- |
| `README.md`       | Presentation: what it is, why, architecture and stack    |
| `docs/ROADMAP.md` | Phases, items and done criteria                          |
| `docs/adr/`       | Architecture decisions and the reasoning behind each     |
| `AGENTS.md`       | Workflow rules                                           |
| `CLAUDE.md`       | Only imports `AGENTS.md`, so Claude Code reads the rules |

- Before creating a `.md`, check whether the topic already has a home. If it does, edit that file.
- Docs are updated in the same PR as the change that affects them.

## Before opening a PR

- Lint, tests and build passing.
- Matching item checked off in `docs/ROADMAP.md`.
- PR description: what changes, why, and how it was tested.
