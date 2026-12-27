---
title: Part XIX · The CLI in Depth
sidebar_position: 28
description: "Part IX (§38–§40) introduced the two faces of 0: the conventional framework verbs, the teaching verbs (§38.1), the loops and schedules (§38.2), the Ink age"
format: md
---

# Part XIX · The CLI in Depth

## 70. The 0 CLI, in depth

Part IX (§38–§40) introduced the two faces of `0`: the conventional framework verbs, the teaching verbs (§38.1), the loops and schedules (§38.2), the Ink agentic console (§39), and the three extension surfaces (§40). This chapter takes those as given and goes one level deeper — the *complete* command surface as a single reference, the console capability by capability, exactly how a plugin grows the CLI at runtime, and the rule for choosing between one-shot verbs and the conversation. The intent here is understanding, not implementation: what each verb is *for*, and which mode you reach for when.

> **[KEY] One binary, two registers**
> 
> `0` is a single oclif binary. Typed with a verb (`0 build`) it is a deterministic, scriptable framework CLI. Typed bare (`0`) it opens the conversational console of §39. Same binary, same `ever.yml`, same data repo, same Agent — only the register changes. Everything in this chapter is one of those two registers, or the seam where a plugin adds to both.


### 70.1 The complete command surface

§38 showed the headline verbs; this is the full reference, grouped by what you are doing. The left column is the literal `0` invocation; the right is a one-line purpose. The deployment-lifecycle verbs (`deploy`/`promote`/`rollback`/`alias`/`inspect`/`logs`/`env`/`link`) keep the names developers already know. The teaching verbs (§38.1) and automation verbs (§38.2) are summarized here for completeness and detailed there.

| Command | Purpose (one line) |
| --- | --- |
| `npx create-ever-zero` | Scaffold a new data repo + `ever.yml` + `.ever/` (a prompt, a folder of docs, or an existing app) |
| `0` | Open the agentic console (the headline experience), or branch on what the directory holds (§24.7) |
| `0 init` | Initialize Zero *in place* in the current repo (in-place init, §24.7) without scaffolding a new one |
| `0 shadow <url>` | Front a live site as a reverse proxy and learn a Zero copy from its traffic; `0 shadow promote <route>` cuts a route over (§24.6) |
| `0 dev` | Run the renderer locally with live reload and a preview URL |
| `0 build` | Snapshot the data repo into deployable artifacts (prebake tiers, warm caches, §8.1) |
| `0 deploy [--prod]` | Deploy via the configured target adapter (§37) |
| `0 promote <deployment>` | Promote an existing build to production without rebuilding |
| `0 rollback [<deployment>]` | Repoint production at a previous deployment instantly |
| `0 alias <deployment> <domain>` | Attach or move a domain/alias onto a deployment |
| `0 inspect <deployment>` | Show one deployment's metadata: routes, tier mix, build log, source commit |
| `0 logs [--follow]` | Stream runtime + render logs from a deployment (§15.1) |
| `0 env <ls/add/update/rm/pull/run>` | Manage secret *references* in `ever.yml` and the target's env store; `run` executes a command with them injected (§33) |
| `0 link` | Bind the local repo to a hosted project on one-app.ever.co (§68) |
| `0 alias`/`0 inspect`/`0 logs` | (the operational triad above — surface what is live, §70.5) |
| `0 add <name>` | Install + configure an extension at runtime (provider or contribution, §70.4) |
| `0 remove <name>` | Uninstall an extension and unwire its `ever.yml` entry |
| `0 plugins <install/list/remove>` | Lower-level management of third-party command plugins (oclif) |
| `0 content <import/validate>` | Import or validate data in the repo non-interactively; editing content is a teaching command, so there is no `0 content update` (§24.4, §38.1) |
| `0 fact / correct / forget` | Teach the model a fact, fix a wrong belief, retract stale knowledge → content (§38.1) |
| `0 prefer / always / never / tone` | Teach a soft preference, a hard rule, a prohibition, a voice → `.ever/instructions.md` (§38.1) |
| `0 memory <edit>` | Edit the durable guidance in `.ever/instructions.md` directly (§38.1) |
| `0 learn <file/url>` | Ingest a document or site as durable knowledge → content + skills (§38.1) |
| `0 connect <dsn>` | Bind a live data source so facts stay fresh (§35) → `.ever/` + a skill (§38.1) |
| `0 goal "<objective>"` | State an objective the loop pursues (§38.2) |
| `0 why <url>` | Ask the model to explain a render's provenance — read-only (§15.2) |
| `0 loop "<goal>"` | Work autonomously toward a goal until an eval/budget bar (§14, §38.2) |
| `0 workflow <name>` | Run a defined deterministic routine from `.ever/workflows/` (§38.2) |
| `0 agents <list/create>` | Manage specialist sub-agents under `.ever/agents/` (own context window + tools); `0 loop`/`0 workflow` may dispatch them as background workers (§14, §38.2) |
| `0 schedule "<cmd>" <cadence>` | Run a teaching/refresh command on a cadence (§38.2) |
| `0 replay [--since <tag>]` | Re-run the teaching journal over the current model + kit (§38.1) |
| `0 watch` | Regenerate as the repo or a connected source changes (§38.2) |
| `0 review / 0 eval` | Run the self-improvement review (§14) / the golden evals (§9.1) |
| `0 ui` | Open the optional dashboard plugin in a browser, Git-backed by the workspace repo (§67) |
| `0 login` | Authenticate to one-app.ever.co or a configured Git host (§70.5) |
| `0 check / 0 config / 0 status` | Diagnostics · read or set `ever.yml` (`--profile <name>` selects a named config overlay, project `.ever/` + user `~/.ever/` scope) · what is live and where (§70.5) |

> **Why the ops verbs are conventional**
> 
> The verbs an operator runs in CI — `build`, `deploy`, `promote`, `rollback`, `env`, `logs`, `inspect`, `alias` — keep familiar names and shapes. The deliberate boredom is the point: the operational surface should feel like nothing new, so that the *novel* surface (teaching a model) is where the learning budget goes.


### 70.2 The agentic console, capability by capability

§39 established that the console is an Ink TUI over the AI SDK tool loop with a permission model. This section lists what it does, row by row. The single fact that shapes every row is that the console *teaches a model and edits a data repo of facts* — the generated code is cached outside the repo and is never the artifact a human reviews.

| Capability | How the `0` console does it |
| --- | --- |
| Core loop | Streaming tool-loop (AI SDK `ToolLoopAgent`): assemble context → call model → dispatch tools mid-stream → feed results back; append-only transcript, live step panel (§39) |
| What tools touch | Data in the repo (Markdown/YAML/JSON) + guidance under `.ever/`; never hand-written components |
| Permission modes | plan · read-only · accept-edits · prompt · bypass; reads run in parallel, edits + rebuilds run sequentially; rules persist per repo (§39). An "edit" is a data diff + targeted re-render (§24.4) |
| Slash commands | Teaching verbs as slashes; `/why`, `/sources`, `/diff`, `/undo`, `/preview`, `/deploy`, `/plan`, `/agents`; MCP prompts as `/mcp__…`; custom in `.ever/commands/` and Skills (§39.1) |
| Plan mode | `/plan` = propose data diff + preview render, apply nothing |
| Sub-agents | Specialist agents under `.ever/agents/` drive loops/evals/renders as background workers (§14) |
| Hooks / lifecycle | Console hooks over the §31 kernel bus + the policy-before-execution gate (§58) |
| Config & profiles | `ever.yml` + `.ever/` project / `~/.ever/` user scope; named profiles via `--profile` |
| Memory | `.ever/instructions.md` + the teaching journal — ordered, replayable, repo-versioned (§38.1) |
| Durable sessions | Resume + compaction (§39); the teaching journal persists intent as repo data, so the session's effect outlives the session (§38.1) |
| MCP | The console consumes MCP tools (§40), and `0 add mcp` makes the site itself an MCP server (§70.4, §64) |
| Status footer | Model, cost, mode, branch, the live preview URL and (once deployed) the production URL (§24.5, §39) |
| Output projection | Tools return Markdown/JSON so a *host* agent can drive Ever Zero too; the human watches the browser preview hot-update |
| Substrate | Ink (§24.5) — the chrome stays thin so the model + data repo are the real product |

> **[KEY] The rendered page is the review surface**
> 
> In the `0` console the review surface is the *rendered page*, not a diff of code — the preview hot-updates as the data diff lands. The diff still exists (it is a Git diff to data, reviewable via `/diff` and revertible via `/undo`), but the primary acceptance signal is "does the site look right," not "is the patch correct." That is why the footer carries a live URL and why accept-edits means *apply the data diff and re-render*, not *apply a patch*.

A short transcript — note the footer and the data-diff acceptance:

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


### 70.3 Two modes, and when each is used

The two registers of §70.1 are not redundant — they serve different operators. The split is the same one every mature tool eventually grows (an interactive shell *and* a scriptable binary), but Zero's interactive side is a model, which sharpens the boundary.

- **One-shot verbs — deterministic, composable, for CI and scripts.** `0 build`, `0 deploy --prod`, `0 promote`, `0 rollback`, `0 env`, `0 eval`, `0 replay`. Each does exactly one thing, exits with a status code, prints machine-readable output, and never opens a prompt. This is what a GitHub Action, a cron, a `Makefile`, or another agent calls. Even *teaching* is scriptable here: `0 fact "…"` and `0 learn <url>` run headless, append to the journal, and exit — so a nightly job can keep the site fresh without a human (§38.2).
- **The conversational console — exploratory, ambiguous, for authoring.** Bare `0`. You reach for it when the change is *under-specified* — "make the hero bolder," "the SF office is 200 people now, fix anything that's stale" — and you want the model to interpret, locate the right files, propose a diff, and let you watch the preview resolve. It is the day-to-day authoring surface (§24.5); it is where you teach (§38.1) and where loops are launched and steered (§38.2).

The rule of thumb: **if you can name the exact change, use a verb; if you can only name the intent, open the console.** They share state, so you move between them freely — author a section in the console, then `0 deploy --prod` from the same shell, or have CI run `0 eval` against what you taught yesterday.

> **The same teaching, headless**
> 
> Because teaching verbs are scriptable, the console is never *required*. A team that prefers code review can keep all authoring in `0 fact "…"` (and the other teaching verbs, §38.1) calls inside pull requests, run `0 eval` as a gate (§9.1), and `0 deploy` on merge — never opening the TUI. The console is the fast path for humans, not a privileged one; anything it does, a verb can do for a pipeline.


### 70.4 A CLI that extensions extend, at runtime

§40 named the three surfaces a plugin contributes to; here is the mechanism and the lifecycle, because "the CLI grows without a core change" is one of Zero's load-bearing claims (§48). The fixed substrate is the oclif command tree, the kernel (`@ever-zero/kernel`), and the AI SDK tool loop. *Everything a plugin adds rides on top of those at install time* — nothing is build-wired.

The three contribution surfaces, all governed by the one permission model of §39:

- **New verbs.** An oclif plugin registers `0 <topic>:<cmd>` — an analytics extension adds `0 analytics report`; a deploy target adds its own `0 <target>:logs`. Loaded dynamically via oclif's plugin system; the command appears in `0 --help` the moment the plugin is installed.
- **New console tools.** A plugin exports AI-SDK `tool()` definitions — or stands up an **MCP server**, so the tools can be written in any language — and they join the agent's tool set, gated by the permission system. This is how `0 add graphql` lets you *wire a GraphQL API to your data by conversation* (§40, §47): the install adds the tool, and the console then uses it.
- **New slash commands.** Short canned prompts or workflows a plugin registers into the console, alongside your own in `.ever/commands/` (§39.1).

The lifecycle that ties it together — and the reason this is *runtime*, not configuration-time:

```
0 add graphql
  ↳ resolve  @ever-zero/proto-graphql        # read the package's `ever` manifest (§47)
  ↳ inspect  declares: ProtocolPoint contribution + console tool `expose_graphql`
  ↳ install  add to node_modules; no rebuild of Ever Zero itself
  ↳ wire     append `graphql` to ever.yml › extensions   (a reviewable data diff)
  ↳ activate kernel loads the plugin; verb `0 graphql:*` + the console tool appear
  ✓ ready    "ask the console what to expose" → it calls expose_graphql
```

The manifest is the hinge. A plugin's `package.json` carries an `ever` block declaring the typed tokens it *provides* (one wins, chosen by config) and the points it *contributes* to (many accumulate) — the provider-vs-contribution distinction of §32 — plus the resources it needs (§33). `0 add` reads that manifest to install and wire; crucially, **the model reads the same manifest to reason about a capability before it is installed** — so the console can answer "can I expose a GraphQL API?" by discovering `@ever-zero/proto-graphql` in the registry, explaining what it would do, and offering to `0 add` it, all within a turn (the mid-flow add shown in Appendix H). Authoring is unchanged from §47: plugins are written against `@ever-zero/plugin` and loaded by the kernel; the CLI is just one more place their contributions surface.

> **[WARN] Never build-wired**
> 
> There is no Zero build step that bakes in a plugin. `0 add` installs into `node_modules` and appends one line to `ever.yml`; the kernel discovers it on next load. This is the same rule the architecture holds everywhere (§48): if a capability could only be added by editing and rebuilding the core, that is a bug in the design. The corollary for the CLI: a plugin can add verbs, console tools, and slash commands to a *running* install, and `0 remove` cleanly reverses it. (In prose, refer to a plugin generically as `ever-plugin-NAME`.)


### 70.5 The operational surface, briefly

Three of the verbs above exist to answer "what is live, and is it healthy?" — the questions an operator asks after `0 deploy`, and the ones §15.1–§15.2 cover from the runtime side. They round out the CLI without new concepts:

- `0 status` / `0 inspect` — what is deployed, at which commit, with which tier mix and which providers resolved (§46); the local read of the same facts the footer shows live.
- `0 logs --follow` — stream render and runtime events (§15.1), including which tier served each request and why a render missed cache.
- `0 why <url>` and `/sources` (console) — provenance: which facts, which skills, which data source produced a page (§15.2). `0 why` is read-only by construction; it asks the model to *explain*, never to change.

Together with `0 login`, `0 link`, and `0 env`, these are the bridge to the hosted platform (§68): the local CLI is the same binary whether you deploy to your own Node/Cloudflare target or to one-app.ever.co — only `0 link` and the deploy provider differ, and both are lines in `ever.yml` (§46), not a different tool.

