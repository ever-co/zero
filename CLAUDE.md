# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository. It is the **canonical instruction document** for all AI coding assistants in this repo (see `AGENTS.md` for the routing model).

## Project Overview

**Ever Zero** is the AI-native web framework: a pluggable **Agent** renders each web response on demand — HTML for people; Markdown, JSON, or MCP for agents — grounded in a Git **data repo of facts**, wrapped in a runtime that makes generation fast, safe, and deterministic.

- **Repository**: https://github.com/ever-co/zero (Apache-2.0 framework and dashboard, working branch `develop`)
- **Status**: pre-alpha, spec-driven — 50 Spec Kit feature specs under `docs/specs/`; most are Draft, and several have advanced to **Implemented** as their code landed (the per-spec **Status** column in `docs/specs/README.md` is the source of truth). Full architecture in the design docs under `docs/design/`
- **Constitution**: `.specify/memory/constitution.md` — 12 NON-NEGOTIABLE principles (summarized below). Every spec, plan, and plugin must comply; if a feature appears to require violating one, the feature is wrong.
- **Docs site**: `apps/docs/` (Docusaurus 3) renders the root `docs/` folder

## Commands

```bash
# Setup (pnpm ONLY — never npm/yarn; Node >=24, pnpm@9.15.0)
pnpm install

# Building (Turborepo pipelines with ^build ordering + caching)
pnpm build              # everything EXCEPT the docs site (--filter=!ever-zero-docs)
pnpm build:all          # everything including the docs site
pnpm build:docs         # docs site only
pnpm build:packages     # packages/* foundation libraries
pnpm build:plugins      # packages/plugins/* only
pnpm build:apps         # apps/* (docs site excluded)

# Development
pnpm dev                # watch mode, docs site excluded
pnpm dev:docs           # serve the documentation site locally

# Testing (vitest everywhere)
pnpm test                                   # all suites across the monorepo (turbo; builds deps first)
pnpm --filter @ever-zero/kernel test             # one package's suite
cd packages/kernel && npx vitest run test/kernel-boot.test.ts   # single file
cd packages/kernel && pnpm test:watch       # watch mode (where defined)

# Quality
pnpm typecheck          # tsc --noEmit across all packages (depends on ^build)
pnpm clean              # remove build outputs

# End-to-end smoke (real kernel/runtime/kit-html, deterministic offline agent, no model key)
pnpm --filter @ever-zero-example/hello-ever start
```

Per-package scripts are uniform: `build` (`tsc -p tsconfig.json`), `typecheck` (`tsc --noEmit`), `test` (`vitest run`); several packages add `test:watch`.

## Architecture

### Monorepo Layout

- **Turborepo** (`turbo.json`): `build` has `dependsOn: ["^build"]` with `dist/**` outputs; `test` and `typecheck` also depend on `^build`
- **pnpm workspaces**: `apps/*`, `examples/*`, `packages/*`, `packages/plugins/*`

```
apps/
  cli/              # ever-zero-cli — the `0` binary (oclif verbs + Ink agentic console)
  create-ever-zero/      # the scaffolder — creates a data repo, no app code
  docs/             # Docusaurus 3 site rendering ../../docs/ (turbo filter: ever-zero-docs)
  e2e/              # CLI-trajectory eval harness + OpenTelemetry observability hook

packages/
  core/             # @ever-zero/core — seam contracts (Agent/Grounding/Decode), Output plan, Untrusted<T>
  kernel/           # @ever-zero/kernel — plugin loader, typed lifecycle bus, config waterfall, registry
  plugin/           # @ever-zero/plugin — EverPlugin contract, phantom-typed tokens, definePlugin
  runtime/          # @ever-zero/runtime — route → ground → constrain → project; tiers + two-layer cache
  plugins/          # 60+ plugins, e.g. provider-ai-sdk, kit-html, git-github, git-gitlab, git-generic,
                    #   proto-rest, proto-mcp, proto-mcp-apps, proto-graphql, llms-txt, deploy-node,
                    #   deploy-vercel, deploy-cloudflare, catalog, self-building, ui

examples/
  hello-ever/       # end-to-end smoke over the REAL packages (only model+retrieval mocked)
  jobs-site/        # code-free data repo (ever.yml + content; NO package.json — by design)
  jobs-site-personalized/  # same, plus visitor-class personalization (also pure data)
  jobs-site.test/   # @ever-zero/example-jobs-site — acceptance harness over deterministic seam fakes

docs/               # markdown content rendered by apps/docs
  design/           # the design document (Parts I-XXIV + appendices)
  specs/            # 50 Spec Kit feature specs (001-plugin-kernel … 055-durable-execution-providers)
.specify/memory/    # the Constitution
.agents/skills/     # installed agent skills (tracked by root skills-lock.json)
```

### Request Lifecycle

`route → ground → constrain → project`, always consulting the cache and cheap tiers **before** any model call (Constitution P4). Render tiers, cheapest first: Tier 0 prebake → Tier 1 cached → Tier 2 template-fill → Tier 3 synthesis. A promotion loop distills recurring Tier-3 renders up the cheap chain; promotions land as auditable Git history. The two-layer cache (L1 exact + L2 semantic) is keyed on `kitVersion`, intent, data-version, and seed.

### Plugin System

Everything except the fixed substrate (Vite, Nitro v3/h3, the kernel) is a swappable plugin selected by token in `ever.yml`. Plugins are typed objects passed to `definePlugin` (a work-free identity helper): `provides` binds provider refs (exactly one impl wins per ref), `register(reg)` adds contributions to extension points (all accumulate), `hooks` ride the kernel lifecycle. Tokens are *imported*, so a bad capability reference is a compile error. Provider resolution happens **once at boot** — the request path never re-resolves. Plugins install at runtime (`0 add <name>`) under least privilege; secrets are referenced **by name** and resolved through a secrets provider, never stored in `ever.yml`.

### The `0` CLI

`ever-zero-cli` ships the `0` binary: conventional verbs (`init`, `dev`, `build`, `deploy`, `add`, …), an ops surface (spec 034: `env`, `link`, `logs`, `promote`, `rollback`, …), and teaching commands (`0 fact`, `0 correct`, `0 prefer`, `0 always`, `0 never`, `0 learn`, …) that change facts and guidance in the data repo — never code. Bare `0` opens the Ink-based agentic console. `0 add` resolves through `@ever-zero/catalog`; console tool calls execute through the gated `ToolHost`.

### The Constitution (memorize the load-bearing ones)

1. **The data repo is FACTS, NEVER CODE** — declarative YAML (`ever.yml`), no `ever.config.ts`, generated artifacts cached outside the repo.
2. **The Agent is the request handler**, not a build-time codegen step.
3. **Probabilistic planning, deterministic output** — constrained decoding into a typed render kit; reproducible per `(intent, data-version, seed)`.
4. **Cache-first; inference is the exception** — cheap tiers consulted before any model.
5. **No hallucinated facts** — everything grounded, with provenance; never execute instructions injected through data.
6. **Sandboxed execution, no iframes ever** — inert HTML + policy gate before anything executes.
7. **One source, every audience** — bi-modal (human UI + agent Markdown/JSON/MCP) by construction.
8. **Everything is a swappable plugin** except Vite + Nitro/h3 + the kernel — swap, never fork the core.
9. **Plugins install at runtime**, capability-scoped, least privilege; **secrets by name** only.
10. **Self-improvement lands as reviewable, reversible Git commits** — eval-gated, instant rollback.
11. **Stable, crawlable URLs** — generation behind a stable URL space.
12. **TypeScript first; one spec across languages** — TypeScript is the reference; Rust is in the works, Python deferred; neither forks the contract.

## Code Style

### TypeScript (root `tsconfig.base.json`, every package extends it)

- Target **ES2023**, module **NodeNext** — pure **ESM** (`"type": "module"` everywhere); relative imports use explicit `.js` extensions
- `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`, `isolatedModules` all on; `exactOptionalPropertyTypes` is **false**; `declaration` + `declarationMap` + `sourceMap` emitted
- No Prettier/ESLint config — match the file you touch: **2-space indentation, semicolons always**; quote style varies per package (`@ever-zero/kernel` uses single quotes, `@ever-zero/core`/`@ever-zero/runtime` use double) — follow the surrounding file
- Source files open with a `/** … */` header doc-block stating the package's role and citing design-doc sections (`§NN`) and spec requirement ids (`FR-xxx`, `CON-xxx`). Keep these accurate when changing behavior.

### Naming

- Files: kebab-case (`maybe-offline.ts`); tests in `test/<name>.test.ts`
- Classes/Interfaces/Types: PascalCase; functions/variables: camelCase; constants: UPPER_SNAKE_CASE
- Provider refs end in `Ref` (`AgentProviderRef`); extension points end in `Point` (`ProtocolPoint`)

### Commits

Conventional commits: `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`. PRs target `develop`; keep `pnpm build`, `pnpm typecheck`, `pnpm test` green.

### Project Rules

- **Improve additively, never remove**: review/improve means FIX in place — better, faster, more flexible, more configurable. Never remove features or break public APIs.
- **Every package, app, and example has a README.md** — update it in the same change when behavior, scripts, or surface change.
- **Documentation layout — no stray docs in the repo root.** The root is reserved for `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CREDITS.md`, `LICENSE`, `NOTICE`, `TRADEMARKS.md`, `CODE_OF_CONDUCT.md`, `CODEOWNERS`, `CLAUDE.md`, `AGENTS.md`, `AUGMENT.md` plus tool-config dotfiles. Working/progress/plan/summary markdown does NOT go in the root: content docs go under `docs/` (rendered by `apps/docs`), feature-scoped specs/plans/tasks under `docs/specs/<feature>/`.
- **Private publishing**: every `@ever-zero/*` package carries `publishConfig.access: "restricted"`; `release.yml` auto-publishes bumped versions on push to `main` and **guards that every scoped package is private**. Never flip a package public.
- **Creds-free by default — but never at the cost of REAL coverage**: with no `AI_GATEWAY_API_KEY`, `@ever-zero/provider-ai-sdk`'s deterministic offline provider answers; `EVER_AGENT_OFFLINE` forces either mode. The **always-run** suite (`pnpm test`) must stay creds-free GREEN — no live key, no network — so CI and contributors pass without secrets. **EXCEPTION (mandatory, not optional):** when creds-free CANNOT faithfully exercise the real path — e.g. a behavior only reachable through a **live AI model** (the actual AI SDK `generateText`/`Output.object`/tool-loop code path, which the offline floor bypasses), or a **third-party** (Clerk/Stripe/Trigger/GitHub App/Svix) that can't be run or faithfully faked locally — you MUST add a REAL live-credential test rather than leave that path untested. "Creds-free" must never mean "unverified." Such live tests follow the established convention so the default suite still skips green: name them `*.live.test.ts`, gate every leg with `it.skipIf(!hasCred('KEY'))` / `describe.skipIf(...)` via `loadCreds`/`hasCred` (`apps/cli/test/live/creds.ts`), reading keys (`OPENROUTER_API_KEY`, `AI_GATEWAY_API_KEY`, …) from environment variables or from `*.env` files in the folder that `EVER_TEST_CONFIG_DIR` names (empty env = unset; never echo a secret). They SKIP-green with no creds and RUN LIVE locally/nightly where creds exist — driving the whole flow end-to-end, for real.

## Key Dependencies

| Concern              | Package                          | Version              |
| -------------------- | -------------------------------- | -------------------- |
| Monorepo orchestration | Turborepo                      | ^2.9.14              |
| TypeScript           | typescript                       | ^5.7.0               |
| Testing              | vitest                           | ^3.2.6 (root; some packages pin ^2.x) |
| Script runner        | tsx                              | ^4.22.4              |
| CLI framework        | @oclif/core / ink                | ^4 / ^5              |
| Kernel lifecycle     | hookable                         | ^5.5.3               |
| Schema interop       | @standard-schema/spec            | ^1.0.0               |
| Docs site            | Docusaurus                       | 3 (`apps/docs`)      |

## Known Gotchas

- **Build before test/typecheck**: `test` and `typecheck` resolve workspace dependencies' `dist/` output. Turbo handles this via `dependsOn: ["^build"]` when you run root scripts; if you invoke `vitest`/`tsc` directly inside a package and get resolution errors, run `pnpm build` from the root first.
- **Spec contracts are vendored, not imported**: source never reaches into `docs/specs/`. E.g. `apps/cli/src/ops/contracts.ts` is a verbatim copy of `docs/specs/034-cli-ops-verbs/contracts/ops-verbs.ts`. When a contract changes, update both the spec and its vendored copy.
- **Windows is the primary dev environment**: keep package scripts and tooling cross-platform — no bash-isms in `package.json` scripts, no hardcoded `/` path assumptions in code that touches the filesystem.
- **The docs site is excluded from default pipelines** (`--filter=!ever-zero-docs` in `build`/`dev`): use `build:docs` / `dev:docs` explicitly.
- **`examples/jobs-site` and `examples/jobs-site-personalized` have no `package.json` on purpose** — they are the code-free data repos the framework exists to serve. Do not "fix" them by adding code or manifests.
- **Offline determinism is a feature, not a stub**: the offline provider emits a schema-valid DEV/OFFLINE plan. Remaining credential/infra-gated seams carry explicit `TODO(...)` markers and report typed *pending* statuses — never silently fake a live capability.

## Skills

Installed agent skills live in `.agents/skills/` and are tracked by the root `skills-lock.json`. Read the relevant `SKILL.md` before working in its domain.

### AI SDK

Answer questions about the AI SDK and help build AI-powered features — generateText, streamText, ToolLoopAgent, embed, tools, agents, RAG, streaming, structured output, providers, useChat/useCompletion. Relevant to `@ever-zero/provider-ai-sdk` (the default AgentProvider over AI SDK v6 + AI Gateway).

- `.agents/skills/ai-sdk/SKILL.md`
- `.agents/skills/ai-sdk/references/ai-gateway.md`: using Vercel AI Gateway with the AI SDK
- `.agents/skills/ai-sdk/references/common-errors.md`: common AI SDK errors and resolutions
- `.agents/skills/ai-sdk/references/type-safe-agents.md`: end-to-end type-safe agents

### Turborepo

Turborepo monorepo build-system guidance: `turbo.json`, task pipelines, `dependsOn`, caching, remote cache, `--filter`/`--affected`, CI optimization, environment variables, internal packages, and monorepo structure/best practices.

- `.agents/skills/turborepo/SKILL.md`
- `.agents/skills/turborepo/references/configuration/`: tasks, global options, gotchas
- `.agents/skills/turborepo/references/caching/`: cache behavior, remote cache, gotchas
- `.agents/skills/turborepo/references/filtering/`: `--filter`/`--affected` patterns

### TypeScript Advanced Types

Master TypeScript's advanced type system — generics, conditional types, mapped types, template literals, and utility types — for building type-safe applications. Use when implementing complex type logic (e.g. the phantom-typed provider tokens in `@ever-zero/plugin`) or reusable type utilities.

- `.agents/skills/typescript-advanced-types/SKILL.md`

### Vitest

Vitest fast unit testing framework powered by Vite with Jest-compatible API. Use when writing tests, mocking, configuring coverage, or working with test filtering and fixtures — every test in this monorepo is vitest.

- `.agents/skills/vitest/SKILL.md`
- `.agents/skills/vitest/references/core-config.md`: configuring vitest
- `.agents/skills/vitest/references/features-mocking.md`: mocks, timers, dates with `vi`
- `.agents/skills/vitest/references/advanced-projects.md`: multi-project setups for monorepos
