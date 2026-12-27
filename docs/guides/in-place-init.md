---
title: In-Place Init & Autodiscovery
sidebar_position: 9
description: Run `0 init` inside an existing repo and Ever Zero meets you where you are — autodiscovering frameworks, content, and data so you begin grounded, not blank.
---

# In-Place Init & Autodiscovery

Running `0` inside a directory that is not empty does not fail — it adapts. Ever Zero's
in-place init and autodiscovery paths are designed so that creating a brand-new repo is an
*optional* onboarding step rather than the only way to begin. (§24.7)

This is distinct from the heavier migration paths. Source-based migration (§24.1) reads
your existing *code* to convert it into data and a kit. Shadow mode (§24.6) learns from
live traffic with no source at all. In-place init keeps your existing app repo intact and
adds Ever Zero *beside* it; autodiscovery grounds the site in content you already have.

See the comparison table in §24.6 for how all five on-ramps relate:

| Adoption path | Needs | Best for |
|---|---|---|
| New repo (onboarding) | nothing — start fresh | greenfield sites; the default create-ever-zero flow |
| **In-place init (§24.7)** | your existing app repo | Next / Astro / any app you keep — Ever Zero moves in beside it |
| **Autodiscovery (§24.7)** | a repo with content | docs / Markdown / JSON you already have |
| Source-based (§24.1) | the codebase | apps you own and want to fully convert |
| Shadow / proxy (§24.6) | only traffic | closed, legacy, or polyglot sites (PHP / .NET / SaaS) |
| Combined | code + traffic | structure from source; priorities + behaviour from traffic |

## How bare `0` decides what to do

`0` branches on what it finds in the current directory:

- **Empty directory** → scaffold a new repo (the `create-ever-zero` flow).
- **Repo with content** (Markdown, YAML, JSON, a `docs/` tree, front-matter) → **autodiscover** and ground the site in the existing material.
- **Detected app** (`next.config`, `astro.config`, `package.json` deps, `app/` or `pages/`) → **offer in-place init**.

One command, three sensible defaults. No flags required.

:::tip `0 init` — the explicit, non-interactive form
`0 init` is a distinct CLI verb that triggers in-place init directly, without the
interactive branching logic above. It is equivalent to bare `0` reaching the
"detected app" branch, but it skips auto-detection and runs unconditionally — making
it reliable in scripts and CI where you do not want the command to open an interactive
console or pause for prompts. Use bare `0` during local development; use `0 init` in
automated pipelines or when you want to initialize Ever Zero in a repo without being asked
questions first. (§70.1)
:::

## In-place init: Ever Zero moves in beside your app

Run `0` inside an existing Next.js, Astro, or any other app repo. Ever Zero detects the
framework from config files and `package.json` dependencies, then offers to **initialize
Ever Zero in place**:

- It adds a `.ever/` folder to the existing repo.
- It writes a root `ever.yml` with sensible defaults.
- It leaves your app — its components, pages, config, and tooling — **completely
  untouched**.

Ever Zero then renders *alongside* your existing app at the routing edge rather than in a
separate project. No new repository is created unless you explicitly ask for one.

:::info In-place vs. source migration
**In-place init** and **source migration** (§24.1) are different operations. In-place init
adds Ever Zero to your repo and starts it grounded in your files — you keep one repo and change
nothing else. Source migration reads your code, extracts schemas, generates skills and
tools, and produces a data repo intended to *replace* the original app. Choose in-place
when you want coexistence; choose source migration when you want conversion.
:::

### The coexistence model

After in-place init, Ever Zero runs as the edge handler and proxies requests that it has not
yet claimed to the existing app (§24 — "Ever Zero in front"). You opt routes in one at a time
via `ever.yml`:

- High-value dynamic surfaces (a personalized landing page, a `/jobs` board) go to Ever Zero
  first.
- Everything else is proxied to the original app unchanged.
- Tier-0/1 routes feel like a normal fast static site; Tier-2/3 earn their inference cost
  where dynamism matters.

Risk is contained to the routes you choose to opt in.

## Autodiscovery: start from what you have already written

Run `0` in a repo that already holds content — Markdown files, JSON or YAML data,
front-matter entries, a `docs/` tree — and the Agent reads and indexes it. The site
begins grounded in your existing material from the first render.

You do not start from a blank prompt. Front-matter Markdown is already a routed collection
with zero additional config (§13.1). For structured data (YAML, JSON) the Agent resolves
the collection's item schema and uses it to understand what each file represents.

Content that autodiscovery recognises without additional instruction:

- Front-matter Markdown in any folder (routed as a collection, §13.1).
- Standalone YAML / JSON files at the repo root or in named folders.
- A `docs/` tree (treated as the documentation collection).
- Any other folder whose files share a consistent shape — the Agent infers the schema.

:::tip Teaching over discovery
Autodiscovery is a bootstrap, not a ceiling. After the first render you can deepen what
the Agent knows through teaching commands:

```
0 fact "the SF office headcount is now 240"
0 learn ./new-jobs/
0 correct "the 'Starter' plan is now called 'Basic' — update every reference"
0 validate
```

Each command resolves to a diff against the data repo and a Git commit — reviewable and
reversible. See §24.4 for the full content-operations surface.
:::

## The `0` agentic console after init

Whether you came in via in-place init or autodiscovery, bare `0` (no arguments) opens
the Ink-based agentic console — a persistent chat loop where you teach the model about
your site in natural language (§24.5):

```
~/acme $ 0
  ◆ Ever Zero — teach me about your site
  > add a careers page with three open roles
  ✓ wrote data/careers/*.md · regenerated /careers
  ──────────────────────────────
  ▲ preview  http://localhost:3000   ·   deploy → acme.sites.example
```

- Each turn produces a **diff to the data** — not to components or code.
- Accepting a change regenerates only the affected routes and warms their caches (§8, §8.1).
- The status footer shows the live preview URL (and the deployed URL if the repo is linked).
- What you teach becomes part of the repo — content as versioned data, lasting guidance
  under `.ever/` — so knowledge compounds instead of evaporating at session end.

:::note Built with Ink
The `0` TUI is built with **Ink** (React for command-line interfaces — the same approach
behind Claude Code's terminal UI), so the CLI is itself a small React tree. The chrome is
thin; the real work is the model plus the data repo.
:::

## What `.ever/` and `ever.yml` contain after init

`0` writes the minimum viable scaffold:

```
.ever/
  skills/        # SKILL.md folders — how to query data sources, what schemas mean (§13.1, §16b)
  kit/           # Seeded component kit — review and edit, not write from scratch (§9.2)
ever.yml         # Root config: model tiers, cache, default routes, improvement policy
```

Nothing in `.ever/` is code in the Constitution's sense (P1 — the data repo is facts,
never code). `ever.yml` is declarative YAML; skills are Markdown teaching files; kit
entries are schemas, not markup. All of it is reviewable, diffable, and under Git.

:::warning Do not add an `ever.config.ts`
The Constitution (P1) is non-negotiable: configuration is declarative YAML (`ever.yml`),
not a TypeScript config file. An `ever.config.ts` is not a valid Ever Zero artifact.
:::

## Relationship to source migration and shadow mode

The three on-ramps that involve an existing app each suit a different situation:

| | In-place init (§24.7) | Source migration (§24.1) | Shadow mode (§24.6) |
|---|---|---|---|
| **Needs** | Your repo | Your codebase | Only traffic |
| **Reads** | Framework config + existing content | Components, entities, DTOs | Request/response pairs |
| **Produces** | `.ever/` + `ever.yml` beside your app | Full data repo + kit replacing the app | Incrementally learned data repo |
| **App relationship** | Coexists (proxied) | Converted | Shadowed then cut over |
| **Best for** | A repo you own and keep | A codebase you want to fully convert | A black box or legacy system |

The paths also compose: run in-place init to get started immediately, then run source
migration on the same repo when you are ready to go further.

## Learn more

- [../design/05-product-and-platform.md](../design/05-product-and-platform.md) — §24.7
  In-place init & autodiscovery, plus the full adoption and migration chapter (§24) covering
  source migration (§24.1), the migration benchmark (§24.2), CMS and document import
  (§24.3), content operations (§24.4), the `0` agentic TUI (§24.5), and shadow mode (§24.6).
