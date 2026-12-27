---
title: The 0 Command Surface
sidebar_position: 2
description: Complete reference for every verb the 0 binary exposes — conventional, ops, teaching, and automation — grouped by what you are doing.
---

# The `0` Command Surface

`0` is a single oclif binary. Typed with a verb (`0 build`) it is a deterministic, scriptable framework CLI. Typed bare (`0`) it opens the conversational console. Same binary, same `ever.yml`, same data repo, same Agent — only the register changes.

:::info One binary, two registers
Everything on this page is one of those two registers, or the seam where a plugin adds to both. §70 goes into the design reasoning; this page is the flat reference.
:::

## Complete command table

Use the [source build](../getting-started.md). The tables use `0` for `node scripts/zero.mjs`. Paths are relative to the repository root. Deployment-lifecycle verbs (`deploy`/`promote`/`rollback`/`alias`/`inspect`/`logs`/`env`/`link`) are modeled directly on the Vercel and Git CLIs developers already carry in their fingers — Ever Zero reuses the idiom rather than inventing one.

| Command | Purpose |
| --- | --- |
| `node scripts/create-ever-zero.mjs` | Scaffold a new data repo + `ever.yml` + `.ever/` (a prompt, a folder of docs, or an existing app) — the `create-next-app` analogue |
| `0` | Open the agentic console (the headline experience), or branch on what the directory holds (§24.7) |
| `0 init` | Initialize Ever Zero *in place* in the current repo (in-place init, §24.7) without scaffolding a new one |
| `0 shadow <url>` | Front a live site as a reverse proxy and learn an Ever Zero copy from its traffic; `0 shadow promote <route>` cuts a route over (§24.6) |
| `0 migrate <url>` | Detect → import → map → verify → cut over a Next/Astro/CMS site into an Ever Zero data repo (the assisted-adoption lifecycle) |
| `0 dev` | Run the renderer locally with live reload and a preview URL — `next dev` / `vite` analogue |
| `0 serve` | Alias of `0 dev` (serve the renderer locally) |
| `0 build` | Snapshot the data repo into deployable artifacts (prebake tiers, warm caches, §8.1) — `next build` analogue |
| `0 deploy [--prod]` | Deploy via the configured target adapter (§37) — `vercel` / `wrangler` analogue |
| `0 promote <deployment>` | Promote an existing build to production without rebuilding — `vercel promote` |
| `0 rollback [<deployment>]` | Repoint production at a previous deployment instantly — `vercel rollback` |
| `0 alias <deployment> <domain>` | Attach or move a domain/alias onto a deployment — `vercel alias` |
| `0 domains` | Manage custom domains attached to this project — `vercel domains` |
| `0 deployments` | List recorded deployments newest-first (env, status, url, commit); alias `0 list` (§49) |
| `0 inspect <deployment>` | Show one deployment's metadata: routes, tier mix, build log, source commit — `vercel inspect` |
| `0 logs [--follow]` | Stream runtime + render logs from a deployment (§15.1) — `vercel logs` |
| `0 env <ls\|add\|update\|rm\|pull\|run>` | Manage secret *references* in `ever.yml` and the target's env store (§33) — `vercel env`; `0 env run -- <cmd>` injects vars without writing to disk |
| `0 secret <ls\|set\|rm>` | Manage secret **values** in the resolved secrets backend (§33, spec 051) — distinct from `0 env`, which manages references |
| `0 plugin <list\|enable\|disable\|config>` | Administer the project's plugins: the manifest-only census, enable/disable activation, and validated per-plugin config (spec 053) |
| `0 link` | Bind the local repo to a hosted project on one-app.ever.co (§68) — `vercel link` |
| `0 pull` | Pull project settings + env from the hosted project into local config — `vercel pull` |
| `0 add <name>` | Install + configure an extension at runtime (provider or contribution, §70.4) — `astro add` analogue |
| `0 remove <name>` | Uninstall an extension and unwire its `ever.yml` entry |
| `0 plugins <install/list/remove>` | Lower-level management of third-party command plugins (oclif) — Heroku/sf plugins analogue |
| `0 content <import/validate>` | Import or validate data in the repo non-interactively; editing content is a teaching command, so there is no `0 content update` (§24.4, §38.1) |
| `0 fact / correct / forget` | Teach the model a fact, fix a wrong belief, retract stale knowledge → content (§38.1) |
| `0 prefer / always / never / tone` | Teach a soft preference, a hard rule, a prohibition, a voice → `.ever/instructions.md` (§38.1) |
| `0 memory <edit>` | Edit the durable guidance in `.ever/instructions.md` directly — the `CLAUDE.md`/`AGENTS.md` analogue, named as a first-class verb (§38.1) |
| `0 validate` | Check the data repo against its schemas and flag stale or contradictory facts — read-only (§38.1) |
| `0 learn <file/url>` | Ingest a document or site as durable knowledge → content + skills (§38.1) |
| `0 connect <dsn>` | Bind a live data source so facts stay fresh (§35) → `.ever/` + a skill (§38.1) |
| `0 goal "<objective>"` | State an objective the loop pursues (§38.2) |
| `0 why <url>` | Ask the model to explain a render's provenance — read-only (§15.2) |
| `0 loop "<goal>"` | Work autonomously toward a goal until an eval/budget bar (§14, §38.2) |
| `0 workflow <name>` | Run a defined deterministic routine from `.ever/workflows/` (§38.2) |
| `0 agents <list/create>` | Manage specialist sub-agents under `.ever/agents/` (own context window + tools); `0 loop`/`0 workflow` may dispatch them as background workers (§14, §38.2) |
| `0 skills <list/inspect>` | Inspect the Agent-Skills surface the project resolved — read-only (§38.1) |
| `0 new <name>` | Scaffold one blank skill (`SKILL.md`) into the resolved layout (spec 042) |
| `0 export <target>` | Materialize the agent for an external target via the generation layer — writes a build artifact outside the data repo, with an honest fidelity map (spec 046, §37) |
| `0 providers <list>` | List the runtimes/providers the kernel resolved for this environment — read-only; alias `0 adapters` frames the same data as the adapters view |
| `0 targets <list>` | List the output targets the render kit ships + their maturity — read-only |
| `0 channels <list/inspect>` | List or inspect the declared inbound channel kinds (§38, spec 038) — read-only |
| `0 compliance` | Show the resolved risk tier + posture, or engage/clear the kill-switch (§39, spec 039) |
| `0 schedule "<cmd>" <cadence>` | Run a teaching/refresh command on a cadence (§38.2) |
| `0 replay [--since <tag>]` | Re-run the teaching journal over the current model + kit (§38.1) |
| `0 watch` | Regenerate as the repo or a connected source changes (§38.2) |
| `0 review / 0 eval` | Run the self-improvement review (§14) / the golden evals (§9.1) |
| `0 ui` | Open the optional dashboard plugin in a browser, Git-backed by the workspace repo (§67) |
| `0 login` | Sign in to Ever One (one-app.ever.co or a configured host) with the device grant; the key is kept per host, by name, never in `ever.yml` (§70.5) |
| `0 logout` / `0 whoami` | Forget the stored Ever One login · show who the key belongs to (workspace, role, scopes, expiry) |
| `0 check / 0 config / 0 status` | Diagnostics · read or set `ever.yml` (`--profile <name>` selects a named config overlay) · what is live and where (§70.5) |

:::tip Why the ops verbs are conventional
Every verb an operator runs in CI — `build`, `deploy`, `promote`, `rollback`, `env`, `logs`, `inspect`, `alias` — keeps a familiar name and shape. The deliberate boredom is the point: the operational surface must feel like nothing new so that the *novel* surface (teaching a model) is where the learning budget goes.
:::

## Conventional verbs

The project lifecycle commands a framework developer recognizes immediately:

| Verb | Analogue |
| --- | --- |
| `node scripts/create-ever-zero.mjs` | `create-next-app` |
| `0 init` | `next init` |
| `0 dev` | `next dev` / `vite` |
| `0 build` | `next build` |
| `0 deploy [--prod]` | `vercel` / `wrangler deploy` |
| `0 add <name>` | `astro add` |
| `0 remove <name>` | — |
| `0 plugins <install/list/remove>` | `heroku plugins` / `sf plugins` |

## Ops verbs

The operational surface (spec 034) so the questions "what is live and is it healthy?" feel familiar:

| Verb | Purpose |
| --- | --- |
| `0 promote <deployment>` | Promote without rebuilding |
| `0 rollback [<deployment>]` | Instant repoint to a previous deployment |
| `0 alias <deployment> <domain>` | Attach or move a domain |
| `0 domains` | Manage custom domains attached to this project — `vercel domains` |
| `0 inspect <deployment>` | Metadata: routes, tier mix, build log, source commit |
| `0 logs [--follow]` | Stream render + runtime events (§15.1) |
| `0 env <ls\|add\|update\|rm\|pull\|run>` | Secret references in `ever.yml` and the target's env store (§33); `0 env run -- <cmd>` injects vars without writing to disk |
| `0 link` | Bind the local repo to a hosted project on one-app.ever.co (§68) |
| `0 pull` | Pull project settings + env from the hosted project into local config — `vercel pull` |
| `0 login` | Sign in to Ever One (one-app.ever.co or `--host`); `0 logout` forgets it, `0 whoami` shows it |
| `0 status` / `0 inspect` | What is deployed, at which commit, with which tier mix and which providers resolved (§46) |

### The operational triad (§70.5)

Three verbs answer "what is live, and is it healthy?" after `0 deploy`:

- **`0 status` / `0 inspect`** — what is deployed, at which commit, with which tier mix and which providers resolved (§46); the local read of the same facts the footer shows live.
- **`0 logs --follow`** — stream render and runtime events (§15.1), including which tier served each request and why a render missed cache.
- **`0 why <url>`** and **`/sources`** (console) — provenance: which facts, which skills, which data source produced a page (§15.2). `0 why` is read-only by construction; it asks the model to *explain*, never to change.

Together with `0 login`, `0 link`, and `0 env`, these are the bridge to the hosted platform (§68). The local CLI is the same binary whether you deploy to your own Node/Cloudflare target or to one-app.ever.co — only `0 link` and the deploy provider differ, and both are lines in `ever.yml` (§46).

## Teaching verbs

Teaching verbs change *facts and guidance* in the data repo — never code. Every intent lands as a reviewable Git diff (Constitution Principle 10).

| Command | What changes | §ref |
| --- | --- | --- |
| `0 fact "<fact>"` | Teach a fact; the model files it in the right content file | §38.1 |
| `0 correct "<wrong belief>"` | Fix a wrong belief in the content | §38.1 |
| `0 forget "<topic>"` | Retract stale knowledge; the model removes it from content | §38.1 |
| `0 prefer "<preference>"` | Record a soft preference → `.ever/instructions.md` | §38.1 |
| `0 always "<rule>"` | Record a hard rule always honoured → `.ever/instructions.md` | §38.1 |
| `0 never "<prohibition>"` | Record a prohibition → `.ever/instructions.md` | §38.1 |
| `0 tone "<voice>"` | Record the rendering voice/tone → `.ever/instructions.md` | §38.1 |
| `0 memory <edit>` | Edit `.ever/instructions.md` directly (the `CLAUDE.md`/`AGENTS.md` analogue) | §38.1 |
| `0 validate` | Check the data repo against its schemas and flag stale or contradictory facts — read-only | §38.1 |
| `0 learn <file/url>` | Ingest a document or site → content + skills | §38.1 |
| `0 connect <dsn>` | Bind a live data source so facts stay fresh → `.ever/` + a skill | §35, §38.1 |
| `0 goal "<objective>"` | State a standing objective the loop pursues | §38.2 |
| `0 replay [--since <tag>]` | Re-run the teaching journal over the current model + kit | §38.1 |
| `0 content <import/validate>` | Import or validate data non-interactively (no `update` — editing is a teaching command) | §24.4, §38.1 |

Teaching verbs are fully scriptable — they run headless, append to the journal, and exit with a status code. A nightly job can keep a site fresh without a human:

```bash
# Headless teaching from CI — no TUI, no prompt
0 fact "The London office opened on 2026-03-15"
0 learn https://example.com/press-release.pdf
0 eval
0 deploy --prod
```

## Automation verbs

| Command | Purpose | §ref |
| --- | --- | --- |
| `0 loop "<goal>"` | Work autonomously toward a goal until an eval/budget bar | §14, §38.2 |
| `0 workflow <name>` | Run a deterministic routine from `.ever/workflows/` | §38.2 |
| `0 agents <list/create>` | Manage specialist sub-agents under `.ever/agents/`; dispatched as background workers by `loop`/`workflow` | §14, §38.2 |
| `0 schedule "<cmd>" <cadence>` | Run any teaching/refresh command on a cadence | §38.2 |
| `0 watch` | Regenerate as the repo or a connected source changes | §38.2 |

:::warning Autonomous loops require an explicit budget
`0 loop` refuses to start without an explicit eval/cost budget. The loop is halted and the result reviewed before anything deploys (§14).
:::

## Agent-surface verbs

These read or materialize the *agent* itself — the resolved providers, skills, output targets, channels, risk posture, and the export/generation layer. Most are read-only mirrors of boot-time resolution; `0 export` is the one that writes an artifact.

| Command | Purpose | §ref |
| --- | --- | --- |
| `0 skills <list/inspect>` | Inspect the Agent-Skills surface the project resolved — read-only (spec 042) | §38.1 |
| `0 new <name>` | Scaffold one blank skill (`SKILL.md`) into the resolved layout (spec 042) | §38.1 |
| `0 export <target>` | Materialize the agent for an external target via the generation layer (037): resolve the target, run generation → eval gate → policy gate → cache, write the artifact **outside** the data repo, and report an honest per-element fidelity map. Owns no codegen; never executes the artifact (spec 046) | §37 |
| `0 providers <list>` / `0 adapters` | List the runtimes/providers the kernel resolved (every `ProviderRef` seam → its single winning impl); a seam selected in `ever.yml` but unbound is reported *selected-but-unresolved* — read-only | §46 |
| `0 targets <list>` | List the output targets the render kit ships + their maturity — read-only | §37 |
| `0 channels <list/inspect>` | List or inspect the declared inbound channel kinds (spec 038) — read-only | §38 |
| `0 compliance` | Show the resolved risk tier + posture, or engage/clear the kill-switch (spec 039) | §39 |

## Two modes, and when each is used

The two registers are not redundant — they serve different operators.

### One-shot verbs — deterministic, composable

`0 build`, `0 deploy --prod`, `0 promote`, `0 rollback`, `0 env`, `0 eval`, `0 replay`. Each does exactly one thing, exits with a status code, prints machine-readable output, and never opens a prompt. This is what a GitHub Action, a cron, a `Makefile`, or another agent calls.

### The conversational console — exploratory, for authoring

Bare `0`. Reach for it when the change is *under-specified* — "make the hero bolder," "the SF office is 200 people now, fix anything stale" — and you want the model to interpret, locate the right files, propose a diff, and let you watch the preview resolve. It is the day-to-day authoring surface (§24.5); it is where you teach (§38.1) and where loops are launched and steered (§38.2).

**Rule of thumb**: if you can name the exact change, use a verb; if you can only name the intent, open the console.

They share state — author a section in the console, then `0 deploy --prod` from the same shell, or have CI run `0 eval` against what you taught yesterday.

:::note Teaching from the console is not required
A team that prefers code review can keep all authoring in `0 fact "…"` calls inside pull requests, run `0 eval` as a gate (§9.1), and `0 deploy` on merge — never opening the TUI. The console is the fast path for humans, not a privileged one; anything it does, a verb can do for a pipeline.
:::

## How extensions grow the CLI at runtime

`0 add <name>` installs a plugin and wires it into `ever.yml` — no rebuild of Ever Zero itself. The plugin can contribute three surfaces (§70.4):

- **New verbs** — registered as oclif sub-commands; appear in `0 --help` immediately after install.
- **New console tools** — AI SDK `tool()` definitions or an MCP server; join the agent's tool set, gated by the permission system.
- **New slash commands** — canned prompts or workflows surfaced in the conversational console.

```
0 add graphql
  ↳ resolve  @ever-zero/proto-graphql        # read the package's `ever` manifest (§47)
  ↳ inspect  declares: ProtocolPoint contribution + console tool `expose_graphql`
  ↳ install  add to node_modules; no rebuild of Ever Zero itself
  ↳ wire     append `graphql` to ever.yml › extensions   (a reviewable data diff)
  ↳ activate kernel loads the plugin; verb `0 graphql:*` + the console tool appear
  ✓ ready    "ask the console what to expose" → it calls expose_graphql
```

:::warning Never build-wired
There is no Ever Zero build step that bakes in a plugin. `0 add` installs into `node_modules` and appends one line to `ever.yml`; the kernel discovers it on next load. If a capability could only be added by editing and rebuilding the core, that is a bug in the design. `0 remove` cleanly reverses any `0 add`.
:::

## Learn more

- [Part XIX · The CLI in Depth](../design/19-cli-in-depth.md) — the complete §70 chapter: the command surface, the agentic console, the two-mode split, and the runtime extension lifecycle.
