---
title: The 0 CLI
sidebar_position: 5
---

# The `0` CLI

Run `pnpm install` and `pnpm build` from the repository root, then run `node scripts/zero.mjs --help`.
The examples use `0` as shorthand for that entry point. When working in a different directory,
pass Node the absolute path to `scripts/zero.mjs` from your [source build](./getting-started.md).

:::note PowerShell
In PowerShell a bare `0` is a number, so `0 build` is a syntax error there: type `zero build` instead (or `ever 0 build` with the [Ever router](https://github.com/ever-co/cli)).
:::

## Two CLIs in one binary

`0` wears two faces — and the choice between them is the choice between *naming a change* and *naming an intent*:

- **Typed with a verb** (`0 build`, `0 deploy --prod`, `0 fact "…"`) it is a deterministic, scriptable framework CLI. Each verb does exactly one thing, exits with a status code, prints machine-readable output, and never opens a prompt. This is what a GitHub Action, a cron, a `Makefile`, or another agent calls.
- **Typed bare** (`0`) it opens the **Ink-based agentic console** — a chat for teaching your site, with a live preview URL in the footer.

Same binary, same `ever.yml`, same data repo, same Agent — only the register changes.

:::tip Rule of thumb
If you can name the exact change, use a verb. If you can only name the intent, open the console. They share state, so you move between them freely — author a section in the console, then `0 deploy --prod` from the same shell.
:::

## Conventional verbs

Beyond conventional project verbs — `init`, `dev`, `build`, `deploy`, `add`, `remove`, `plugins`, `check`, `validate`, `eval`, `review`, `promote`, `rollback`, `migrate`, `ui`, … — it ships a full **ops surface** (spec 034) so the ops verbs are where operators expect them:

- **Ops verbs** — `env`, `link`, `pull`, `logs`, `inspect`, `domains`, `alias`, `login`, `status`
- **Operational-surface verbs (v4)** — `deployments` (alias `list`, the queryable deploy history — 049), `secret` (secret *values* in the resolved backend — 051), `plugin` (per-project plugin admin — 053); the `logs` and `domains` verbs are widened by 050/052 to their provider-backed subcommand/flag surface
- **Automation verbs** — `watch`, `loop`, `workflow`, `schedule`, `agents`, `connect`
- **Migration & adoption verbs** — `shadow` (front a live origin as a reverse proxy to learn from traffic), `init`

The deployment-lifecycle verbs are modeled directly on the Vercel and Git CLIs developers already carry — Ever Zero reuses the idiom rather than inventing one. Ever Zero earns the right to be strange about authoring by being utterly conventional about shipping.

| Command | Does | Analogue |
|---------|------|----------|
| `node scripts/create-ever-zero.mjs` | Scaffold a site + data repo (a prompt, or a folder of docs) | create-next-app |
| `0` | Open the agentic console (the headline experience) | claude · codex |
| `0 dev` | Run the renderer locally with live reload + preview URL | next dev |
| `0 build` | Snapshot the data repo into deployable artifacts | next build |
| `0 deploy [--prod]` | Deploy via the configured target adapter; `--prebuilt` skips re-rendering | vercel · wrangler |
| `0 promote <id>` | Instant alias re-point to an existing render (no rebuild) | vercel promote |
| `0 rollback [id]` | Instant revert of production to a prior render | vercel rollback |
| `0 deployments [--env] [--project] [--limit] [--json]` (alias `0 list`) | Read-only, creds-free listing of the recorded deployment **events**, newest-first, from the local `ever.output/deployments.json` store (via the creds-free `DeploymentsProvider` default) (each row shows the build lifecycle status *and* the url state — a real url or an honest `pending (<reason>)`, never fabricated); a hosted target's durable provider replaces the local default behind `ever.deployments` (049) | vercel ls |
| `0 logs [--follow] [--level] [--source] [--json]` | Provenance-rich render traces (model/version/seed + cache-hit), filterable by level/source and backed by the resolved `LogsProvider` (`ever.logs`, `otel:log-store` default exporter); `--follow` streams the live tail over the relay (050) | vercel logs |
| `0 inspect <id>` | Deployment/render info; `--logs` for build logs | vercel inspect |
| `0 env <ls\|add\|update\|rm\|pull\|run>` | Manage secret *references* **by name** across production/preview/development; `0 env run -- <cmd>` injects vars without writing to disk. Distinct from `0 secret`, which manages secret *values* in the resolved backend | vercel env |
| `0 secret <ls\|set\|rm\|get\|descriptors>` | Manage secret **values** in the ONE resolved secrets backend (`SecretsProviderRef`, token `ever.secrets`): `ls` lists names + metadata only (never values); `get` on a write-only backend reports the limitation honestly; backends `ever` (creds-free OSS sealed local store, full CRUD — the default), `github` (write-only), `doppler` (full CRUD) (051) | — |
| `0 link / 0 pull` | Bind the data repo; pull project settings + env into config | vercel link / pull |
| `0 domains <ls\|add\|rm\|verify\|attach\|detach> [<domain>] [<project>]` / `0 alias` | Manage **existing** custom domains behind the resolved `DomainsProvider` (`ever.domains`): `add` begins tracking + returns the DNS challenge; `verify` re-checks against real DNS; `attach`/`detach` record verified names on projects. Works creds-free via the local `.ever/domains.json` default (052). `0 alias` attaches/moves a URL onto a deployment | vercel domains / alias |
| `0 add <extension>` | Install + configure an extension at runtime | astro add |
| `0 plugin <list\|enable\|disable\|config> [<name>] [--layer] [--options]` | Per-project plugin **administration** over the shared `@ever-zero/plugin-admin` seam (053): `list` is the manifest-only (no-exec) census; `enable`/`disable` write a provider's selection layer (one wins) or an accumulating extension token — deactivate ≠ uninstall; `config` validates `--options '<json>'` against the plugin's `configSchema` before writing `plugins.<name>.options`. Distinct from `0 plugins` below | — |
| `0 plugins <install\|list\|remove>` | Lower-level management of third-party command plugins (oclif) — the CLI-extension mechanism, **not** the per-project `0 plugin` admin verb | heroku/sf plugins |
| `0 check · 0 login · 0 config · 0 status` | Diagnostics · auth · configuration · what is live | astro check |

## Teaching commands

On top of those, `0` exposes a set of **teaching commands** that change the *facts and guidance* in the data repo — never code — so the next render improves:

| Command | What it does |
|---------|--------------|
| `0 fact` | Teach a fact — the model files it where it belongs (→ content). |
| `0 correct` | Fix a wrong belief (→ the relevant content). |
| `0 forget` | Retract stale knowledge as an intent — the model removes it from content. |
| `0 prefer` | Record a soft preference (→ `.ever/instructions.md`). |
| `0 always` | Record a hard rule that is always honoured (→ `.ever/instructions.md`). |
| `0 never` | Record a prohibition — never do this (→ `.ever/instructions.md`). |
| `0 tone` | Record the rendering voice/tone (→ `.ever/instructions.md`). |
| `0 goal` | Record a standing objective for the autonomous loop. |
| `0 learn` | Ingest a file or site as an intent — distilled into durable content + a reusable skill. |
| `0 content` | Bulk-import data records (markdown / yaml / json), or run a read-only schema check. |
| `0 connect` | Bind a live data source as an intent — the model writes the wiring plus a skill. |
| `0 why` | Surface which facts, skills, and data source produced a given render. |
| `0 replay` | Re-run the teaching journal over the current model + kit. |
| `0 memory <edit>` | Edit the durable guidance in `.ever/instructions.md` directly — the `CLAUDE.md`/`AGENTS.md` analogue. |

Each teaching/automation intent lands as a reviewable Git diff in the data repo (Constitution Principle 10), and the autonomous `0 loop` refuses to start without an explicit budget.

:::note You coach; the model edits
`0 fact` is not a hardcoded field write — it is a prompt the model interprets, deciding *where* the fact belongs and *what else* it implies, then proposing a reviewable diff (§24.4). Teaching compounds: the model gets better at *your* site the more you coach it.
:::

**Teaching is recorded as a replayable history.** Every `fact`, `correct`, `prefer`, `goal` is appended to a **teaching journal** (`.ever/journal/`) in the data repo. Because an Ever Zero site is a function of its data *and* its teaching, that history is **replayable**: `0 replay` re-runs the sequence of intents over a new model, a new kit, or a forked repo — the education is portable across models, not trapped in one. `.ever/instructions.md` + the teaching journal are Ever Zero's `CLAUDE.md` / `AGENTS.md` analogue: durable, repo-versioned guidance, but *ordered and replayable* where the agent CLIs keep only the latest state.

## Loops, workflows & schedules

Teaching is one-shot; sometimes you want the model to keep working, or to repeat a routine. These commands automate the agent — they are the self-improvement loop (§14) and traffic-aware prebake (§8.1) exposed as invokable verbs:

| Command | Does |
|---------|------|
| `0 loop "<goal>"` | Work autonomously toward a goal until a stop bar (eval / budget) is hit (§14). |
| `0 workflow <name>` | Run a defined multi-step routine from `.ever/workflows/` (learn data → regenerate → eval → deploy). |
| `0 schedule "<cmd>" <cadence>` | Run a teaching/refresh command on a cadence — re-learn a source, re-prebake from traffic (§8.1). |
| `0 replay [--since <tag>]` | Re-run the teaching journal over the current model + kit — reconstruct or port the site's learned behaviour to a new model. |
| `0 watch` | The dev loop: regenerate as the repo or a connected source changes. |
| `0 agents <list/create>` | Manage specialist sub-agents under `.ever/agents/` (own context window + tool set) that loops/workflows dispatch. |
| `0 review · 0 eval` | Run the self-improvement review pass (§14) / the golden evals (§9.1). |

A `0 loop` or `0 workflow` need not run in the foreground: it can **dispatch specialist sub-agents** — each with its own context window and a scoped tool set, defined under `.ever/agents/` — so a long render, an eval sweep, or a background refresh proceeds without blocking the console.

:::note A workflow vs. a loop
A workflow is *deterministic* steps you define; a loop is *autonomous* work toward a goal, bounded by an eval bar and a budget so it cannot run away (§25). Both are scriptable: `0 fact "…"` and `0 learn <url>` run headless, append to the journal, and exit — so a nightly job can keep the site fresh without a human.
:::

## The agentic console

Running the bare `0` with no arguments opens the **Ink-based agentic console** — a chat for teaching your site, with a live preview URL in the footer. `0 ui` opens the optional `@ever-zero/plugin-ui` dashboard over your workspace repo.

In the console, tool calls execute through the **`ToolHost`** — the single gated path a plugin/MCP tool reaches the agent.

The console follows the loop that agentic CLIs have converged on:

- **Streaming-first tool loop.** Context assembles, the model streams a reply, tool calls dispatch mid-stream; results feed back until the turn is done (the AI SDK `ToolLoopAgent`).
- **Permission model** — five modes mirroring Claude Code: `plan` (propose data diffs + a preview render, apply nothing), `read-only`, `accept-edits` (auto-apply data edits + rebuild), `prompt` (confirm each write), `bypass` (auto-approve without confirmation). Read-only tools run in parallel; edits and builds run sequentially; allow-rules persist per repo.
- **Durable sessions.** Context persists with resume, compaction, and **checkpoint/rewind** (roll the data repo + conversation back to a prior point), so teaching the site is a continuing conversation, not a one-shot.
- **Status footer** showing the model, mode, token/cost, branch, the **live preview URL**, and the deployed URL once it is live.

:::tip The load-bearing difference from code CLIs
In the `0` console you read a *rendered page* — the preview hot-updates as the data diff lands. The diff still exists (reviewable via `/diff`, revertible via `/undo`), but the primary acceptance signal is "does the site look right," not "is the patch correct."
:::

A short example session:

```
~/acme $ 0
  ◆ Ever Zero — teach me about your site       preview ▸ http://localhost:3000

> add a benefits section to /careers, lead with health + remote
  ⟳ read content/careers.md … editing
  + content/careers/benefits.md   (4 items)
  ✓ rendered /careers              preview updated   (/diff to review · /undo)

> /mode accept-edits
  mode → accept-edits   (data edits auto-apply + re-render; you watch the preview)

  acme · anthropic▸openai · accept-edits · main · $0.01 · preview ▸ localhost:3000
```

## Installing skills and plugins

`0 add <name>` resolves through **`@ever-zero/catalog`**:

- a catalogued **skill** is pulled into `.ever/skills/` (via `installSkill`);
- a **plugin** short-name resolves to its real `@ever-zero/*` package (via `resolveCatalogPackage`) and is wired into `ever.yml` as a reviewable data diff.

Plugins install at runtime under least privilege — each declares the resources it needs (network hosts, secrets, filesystem) in its manifest, and the kernel grants only those (Principle 9). Secrets are referenced by name and resolved through a secrets provider — never stored in `ever.yml`.

## Runtime CLI extensibility

Because the CLI is the front door, extensions plug into it on three surfaces, all governed by the same permission model (§40, §70.4):

- **New commands** — an oclif plugin adds `0 <topic>:<cmd>` (an analytics extension adds `0 analytics report`). Loaded dynamically; no core change, no rebuild of Ever Zero itself.
- **New console tools** — an extension exports AI-SDK `tool()` definitions (or an **MCP server**, so tools can be written in any language) that join the agent's tool set, gated by the permission system. These same tools also join the **render Agent's** tool loop — not only the console agent. This is how `0 add graphql` lets the console *wire a GraphQL API to your data by conversation*.
- **New slash commands** — short workflows or canned prompts a plugin registers into the console.

The install lifecycle — and why this is *runtime*, not configuration-time:

```
0 add graphql
  ↳ resolve  @ever-zero/proto-graphql        # read the package's `ever` manifest
  ↳ inspect  declares: ProtocolPoint contribution + console tool `expose_graphql`
  ↳ install  add to node_modules; no rebuild of Ever Zero itself
  ↳ wire     append `graphql` to ever.yml › extensions   (a reviewable data diff)
  ↳ activate kernel loads the plugin; verb `0 graphql:*` + the console tool appear
  ✓ ready    "ask the console what to expose" → it calls expose_graphql
```

Discovery uses the same `@ever-zero/plugin-NAME` manifest as the kernel: the model can list available capabilities, install one with `0 add`, and configure it — closing the loop between the modular architecture and the human (or agent) driving it.

:::warning Never build-wired
There is no Ever Zero build step that bakes in a plugin. `0 add` installs into `node_modules` and appends one line to `ever.yml`; the kernel discovers it on next load. `0 remove` cleanly reverses it. If a capability could only be added by editing and rebuilding the core, that is a bug in the design.
:::

## No model key required

`0` is **demoable creds-free**: with no model credential configured, `@ever-zero/provider-ai-sdk`'s offline provider answers with a deterministic, schema-valid DEV/OFFLINE plan. The real model path activates automatically when `AI_GATEWAY_API_KEY` (or a granted secret handle) is set; force either mode with `EVER_AGENT_OFFLINE`.

For the full command surface see the [`apps/cli` README](https://github.com/ever-co/zero/tree/develop/apps/cli) and the CLI specs ([005-cli-verbs](./specs/005-cli-verbs/spec.md), [006-cli-console](./specs/006-cli-console/spec.md), [034-cli-ops-verbs](./specs/034-cli-ops-verbs/spec.md)).

## Learn more

- [Part IX · The 0 CLI](./design/09-the-0-cli.md) — two CLIs in one binary (§38), teaching commands (§38.1), loops/workflows/schedules (§38.2), the agentic console (§39), CLI extensibility (§40).
- [Part XIX · The CLI in Depth](./design/19-cli-in-depth.md) — complete command surface reference (§70.1), the console capability by capability (§70.2), when to use a verb vs. the console (§70.3), runtime extension lifecycle (§70.4), operational surface (§70.5).
