# Ever Zero Framework - Augment Code Instructions

## 📖 Canonical Instructions

To avoid duplication, this file is only a light entrypoint. For full project rules, see:

- **Primary project rules (all AI)**: [`CLAUDE.md`](./CLAUDE.md)
- **Project-wide AI index**: [`AGENTS.md`](./AGENTS.md)
- **The Constitution (non-negotiable)**: [`.specify/memory/constitution.md`](./.specify/memory/constitution.md)

Augment Code should read those files first and treat them as the source of truth.

## 🔗 Quick Links

- **Repository**: https://github.com/ever-co/zero
- **Docs content**: [`docs/`](./docs/) (rendered by `apps/docs`)
- **Specs**: [`docs/specs/`](./docs/specs/) · **Design**: [`docs/design/`](./docs/design/)

## 🚀 Quick Start

```bash
# Install dependencies (pnpm only — never npm/yarn; Node >=24)
pnpm install

# End-to-end smoke (no model key needed — offline provider)
pnpm --filter @ever-zero-example/hello-ever start

# Build, type-check, test
pnpm build
pnpm typecheck
pnpm test
```

## 📚 Other AI Assistant Files

- **Cursor / multi-agent entrypoint**: See [`AGENTS.md`](AGENTS.md)
- **Claude (standalone)**: See [`CLAUDE.md`](CLAUDE.md)
- **GitHub Copilot**: See [`.github/copilot-instructions.md`](.github/copilot-instructions.md)
