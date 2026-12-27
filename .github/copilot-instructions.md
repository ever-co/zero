# GitHub Copilot Instructions - Ever Zero Framework

## Canonical Rules

For the full, always up-to-date project guide, see [`CLAUDE.md`](../CLAUDE.md) (canonical) and [`AGENTS.md`](../AGENTS.md) (multi-agent index). This Copilot file only provides lightweight hints.

You're working on **Ever Zero**, the AI-native web framework: a pluggable Agent renders web responses on demand from a Git data repo of facts.

- **Repository**: https://github.com/ever-co/zero (Apache-2.0, working branch `develop`)
- **Constitution** (non-negotiable principles): [`.specify/memory/constitution.md`](../.specify/memory/constitution.md)

## Quick Facts

- **Monorepo**: Turborepo + pnpm workspaces (`apps/*`, `examples/*`, `packages/*`, `packages/plugins/*`)
- **Package manager**: pnpm 9.15 only (never npm/yarn); **Node.js >=24**
- **Language**: TypeScript ~5.7, strict, ESM-only (`"type": "module"`, NodeNext, explicit `.js` import extensions)
- **Testing**: vitest everywhere; `test`/`typecheck` depend on `^build` (run `pnpm build` from root first)
- **Style**: 2-space indent, semicolons; match the surrounding file's quote style; kebab-case filenames

## Commands

```bash
pnpm install
pnpm build          # everything except the docs site
pnpm typecheck
pnpm test
pnpm --filter @ever-zero/kernel test          # one package
pnpm --filter @ever-zero-example/hello-ever start   # e2e smoke, no model key
```

## Do / Don't

- DO keep changes **additive** — never remove features or break public APIs.
- DO update the affected package's `README.md` in the same change.
- DO use conventional commits (`feat:` / `fix:` / `docs:` / `refactor:` / `test:` / `chore:`).
- DON'T put working/progress/plan markdown in the repo root — content goes under `docs/`, specs under `docs/specs/<feature>/`.
- DON'T add code to data repos (`examples/jobs-site*`) — the data repo is **facts, never code**.
- DON'T make the **always-run** suite require live credentials — it stays creds-free GREEN via the offline provider. DO add a creds-GATED `*.live.test.ts` (`it.skipIf(!hasCred('KEY'))`) when creds-free can't faithfully test the real path (a live AI model / Clerk / Stripe / Trigger) — "creds-free" must never mean "untested". See CLAUDE.md "Creds-free by default — but never at the cost of REAL coverage".
- DON'T flip any `@ever-zero/*` package public — `publishConfig.access` stays `"restricted"`.

For everything else (architecture, request lifecycle, plugin system, gotchas, skills), **read [`CLAUDE.md`](../CLAUDE.md)** — do not restate or guess.
