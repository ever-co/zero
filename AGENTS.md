# Ever Zero Framework – Project Instructions for AI Agents

This repository uses **AGENTS.md** as the primary, shared instruction file for all AI coding assistants.

## Canonical Source of Truth

For all AI agents (Cursor, Claude, Augment Code, GitHub Copilot, etc.):

- **Treat `CLAUDE.md` as the canonical, detailed instruction document** for this project.
- Do **not** duplicate or reinvent project rules if they already exist in `CLAUDE.md`.

### Read These First

1. **Primary project rules**: [`CLAUDE.md`](./CLAUDE.md)
2. **The Constitution** (non-negotiable principles): [`.specify/memory/constitution.md`](./.specify/memory/constitution.md)
3. **Augment-specific wrapper**: [`AUGMENT.md`](./AUGMENT.md)
4. **Copilot-specific hints**: [`.github/copilot-instructions.md`](./.github/copilot-instructions.md)

When in doubt, prefer the guidance in `CLAUDE.md` and only add tool-specific nuances in your own context.

## Instruction Layering

1. **Root index – `AGENTS.md` (this file)**: Multi-agent entrypoint and meta-rules. Keep this light and focused on routing different tools to the right docs.
2. **Canonical manual – `CLAUDE.md`**: Single, detailed source of truth for project architecture, workflows, conventions, and general AI behavior.
3. **Tool-specific supplements**: Files like `AUGMENT.md` and `.github/copilot-instructions.md` may add small, tool-specific nuances, but should reference `CLAUDE.md` instead of duplicating it.

## How Cursor Should Use This File

Cursor supports `AGENTS.md` in the project root. When operating in this repository, Cursor agents should:

1. Load **this `AGENTS.md`**.
2. Then load and follow **`CLAUDE.md`** as the main rule set.
3. Optionally consult **`AUGMENT.md`** or `.github/copilot-instructions.md` for quick references.

## High-Level Project Pointers (Non-Duplicative)

These are minimal, high-signal reminders; full details are in `CLAUDE.md`.

- This is a **TypeScript monorepo** built with **Turborepo** and **pnpm workspaces** (`apps/*`, `examples/*`, `packages/*`, `packages/plugins/*`).
- Use **pnpm** only (no npm/yarn). Node.js **>=24**, pnpm **9.15**.
- Strict, ESM-only TypeScript (`"type": "module"`, NodeNext, explicit `.js` import extensions); tests are **vitest**; build before test (turbo handles `^build`).
- **The Constitution is non-negotiable** — above all: the data repo stores **FACTS, NEVER CODE**; cache-first (inference is the exception); constrained decoding to deterministic output; swappable plugins, never a forked core; secrets by name; self-improvement lands as reviewable Git commits.
- **Improve additively**: fix in place; never remove features or break public APIs.
- **No stray docs in the repo root.** Working/progress/plan/summary markdown never goes in the root (reserved for `README.md`, `CLAUDE.md`, `AGENTS.md`, `AUGMENT.md` + tool dotfiles) — content docs go under `docs/`, feature specs under `docs/specs/<feature>/`. See the "Documentation layout" rule in `CLAUDE.md`.

For architecture, testing patterns, publishing, and detailed conventions, **do not restate them here** — instead, **read and follow `CLAUDE.md`**.

## Central Documentation

- **Repository**: https://github.com/ever-co/zero
- **Docs content**: [`docs/`](./docs/) (rendered by `apps/docs`); specs in [`docs/specs/`](./docs/specs/); the design document at [`docs/design/`](./docs/design/) (the original design paper (PDF), now split into Markdown)

## When Extending Rules

1. Prefer updating **`CLAUDE.md`** so all agents benefit.
2. Keep **this `AGENTS.md`** short and focused on **linking** to canonical sources.
3. Only add content here if it is tool-routing behavior that cannot live elsewhere.

Avoid copying large sections from `CLAUDE.md` into this file — link instead.
