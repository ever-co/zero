# Implementation Plan: The 0 CLI command surface (oclif + teaching)

**Spec**: ./spec.md · **Repo**: ever

> Scope: the `0` binary's **command surface** — its two registers (verb-typed framework CLI;
> bare agentic console), the conventional operator verbs, the novel teaching verbs, the
> automation/adoption verbs, and the runtime plugin-contributed verb mechanism. This feature
> owns **how a verb is routed, parsed, dispatched, journalled, and how plugins extend the
> tree** — not the internals the verbs drive. The bare-`0` agentic console's *internal*
> behaviour (streaming tool loop, permission modes, transcript, slash-command set, durable
> sessions) is **feature 006** (`apps/cli` console); the scaffold/init/autodiscovery branch is
> **feature 011**; the shadow proxy/parity loop is **feature 014**; render/build/deploy internals
> are features 003/004/010; the model's diff-placement reasoning is the Agent/data-repo features.
> This plan covers only the surface that fronts all of them.
> Everything traces to the design doc (§38/Table 20, §38.1/Table 30, §38.2, §39/§39.1, §40, §24.4/§24.5/§24.6/§24.7,
> §62/Table 33, §70.1/§70.3/§70.4/§70.5, §71.4, §76.5, §65.3 Listing 15, Appendix L.4); nothing is invented.
>
> **v2 delta.** This plan reflects the v2 teaching/ops changes: **no `0 content update` verb** (editing content IS teaching — §24.4/§38.1), the new teaching verbs **`0 init` / `0 memory <edit>` / `0 validate`**, and the surviving non-teaching data verb **`0 import`**; plus the **ops layer** (`env/link/pull/promote/rollback/logs/inspect/domains/alias`). The **detailed semantics** of the ops layer and the post-2024 console primitives (`/plan`, `.ever/agents/`, hooks, `--profile`, `/mcp__…`, `/rewind`) are owned by **`034-cli-ops-verbs`** (the v2 delta over this feature and `006-cli-console`); the Skills/Memory/Tools primitives by **`027-agentic-primitives`**; the journal/replay loop by **`013-self-improvement`**. This plan carries the canonical verb tree + dispatch and cross-references 034/027/013 for their deep behavior.
>
> **SHIPPED-STATE (as-built in `apps/cli`, reconciled into this plan).** The implemented surface differs from the plan sketch in additive, non-removing ways: (1) `0 content` is **RETAINED but SCOPED** to `import|validate` (no `update`) instead of being deleted, and a top-level `0 validate` is also exposed (spec FR-009d); there is no standalone `0 import` (ingest = `0 content import`). (2) Two additive verbs ship beyond the original tree: **`0 agents <list|create>`** (FR-009e, §38.2 sub-agents) and **`0 migrate [<section>]`** (FR-009f, feature 015). (3) `0 replay` ships `--since/--model/--kit/--fork` (FR-033). (4) Additive base seams: `requiresBoot` (boot-skipping read-only verbs), a universal `--profile` overlay (FR-031/FR-032), a richer `CommandContext` (`repo`/`resolved`/`journal`/`config`/`profile`/`log`, nullable `agent`), and a `JournalEntry.sideEffecting?` flag (replay-excluded). (5) The package ships as name `"0"` with `bin: ./dist/bin/run.js`; oclif `topicSeparator` is a SPACE. Every contract guarantee (one-shot, machine output, status-code exit, never-prompt, intent-not-CRUD, read-only `why`/`validate`, no `content update`) is upheld.

## Technical Context

| Concern | Choice | WHY (Appendix L / design anchor) |
|---|---|---|
| **Language / runtime** | TypeScript on **Node ≥ 24** (Active LTS) | Appendix L.1 Table 34: latest LTS, above Vite 8's floor; one ecosystem for Agent + web + CLI (§43). Constitution Principle 12 — the MVP ships a single complete TypeScript runtime; Python/Rust deferred, MUST NOT fork the contract. |
| **Verb routing / flags / topics** | **oclif** | Appendix L.4 Table 37 ("oclif + Ink — oclif for routing / flags / plugins"); §38 / §70 (lines 2893, 4427): "`0` is a single oclif binary". Chosen *because* it is "the one mainstream Node CLI framework with a real third-party plugin system — dynamic command loading, topic routing, runtime `plugins:install`" (§70.4, lines 4719–4725). Alternative beaten: Clipanion / citty ("citty if cold-start matters", §43 Table 21 line 3217). |
| **Topic/namespace verbs** | oclif **topic routing** for `0 <topic>:<cmd>` | §70.4 (lines 3074, 4724): "an oclif plugin registers `0 <topic>:<cmd>`" — e.g. `0 analytics report`, `0 graphql:*`. The colon form is oclif's native topic separator; the plugin tree appears in `0 --help` "the moment the plugin is installed" (line 4726). |
| **Runtime plugin loading** | oclif **plugin system** (`@oclif/plugin-plugins`) over the kernel's manifest | §70.4 (lines 4719–4760): "Loaded dynamically via oclif's plugin system … never build-wired". `0 plugins <install/list/remove>` is the lower-level oclif surface; `0 add/remove` is the higher-level extension verb that *also* wires `ever.yml` (§40, line 4494). Resolution/grant/wiring is delegated to **`@ever-zero/kernel`** (feature 001), not re-implemented here. |
| **Bare-`0` console** | **Ink 7** (React TUI), launched as the no-verb default command | Appendix L.4 / §39 (line 3027): "bare `0` opens a terminal UI built with Ink". This plan owns only the **dispatch** into the console (and the branch when the dir is not an Ever Zero repo, delegated to 011); the console's loop/permissions/slashes are **feature 006**. |
| **Agent access** | only through **`AgentProvider`** (default: AI SDK 6 + AI Gateway, hosted-first) | Constitution Principle 8; Appendix L.2 Table 35. Every teaching verb is "a prompt the model interprets" (§38.1 line 2981) — so `0 fact`/`correct`/`learn`/`loop`/`why` reach the model through the same `AgentProvider` socket the console uses, never a bespoke client. Constrained decoding (XGrammar/llguidance) is a self-hosted-tier concern, out of scope here (Appendix L.2/L.5). |
| **Config format** | **`ever.yml`** — declarative YAML (one parser; JSON is a YAML subset) | Appendix L.1 Table 34: `ever.yml` chosen, `ever.config.ts` **rejected (executable)**. Constitution Principle 1. `0 config` reads/sets it; `0 add/remove`/`0 env` edit it as a **reviewable data diff** (§70.4 line 4740). |
| **Content editing (v2)** | **no `0 content update` verb** — editing content IS teaching | §24.4 (line 2391–2392) + §38.1 Table 30 (line 3332–3333): "Content edits are teaching commands … there is no separate `0 content update` verb." So `apps/cli` exposes **no** direct content field-write verb; content changes route through `fact`/`correct`/`forget`/`learn` → `AgentProvider` → reviewable diff. The two surviving non-teaching data verbs are `import` (ingest external sources) and `0 validate` (read-only schema/consistency check, §38 Table 20 line 3257). The **only** direct-edit escape hatch is `0 memory <edit>`, scoped to durable guidance (`.ever/instructions.md`), never content (§38.1 Table 30 line 3320). **SHIPPED:** bulk ingest is `0 content import` under a SCOPED `0 content <import|validate>` topic (the `0 content` name retained, `update` action removed) AND a top-level `0 validate` — both reconcile the import/validate surface-shape clarification (spec FR-009d). The detailed v2 delta (incl. console primitives) is owned by **spec 034** (`034-cli-ops-verbs`). |
| **Teaching journal storage** | append-only ordered files under **`.ever/journal/`** in the data repo (committed) | §38.1 (lines 2985–2990), §45 Listing 16 (line 3336): "ordered teaching prompts — replayable over a new model". The journal is **facts about how the site was taught**, "not code", versioned like everything else (line 2987). Written through the **`GitProvider`** seam (isomorphic-git + Octokit, Appendix L.4), never a shelled-out `git`. |
| **Instructions / guidance storage** | **`.ever/instructions.md`** (durable guidance) | §38.1 Table 30: `prefer/always/never/tone` land in `.ever/instructions.md`; `connect` lands in `.ever/` + a skill; `learn` lands in content + skills. Facts/corrections/forgets land in **content/**. The CLI never writes a component (Constitution Principle 1; spec FR-011). **v2:** `0 init` (line 3315–3319) scaffolds `.ever/instructions.md` + the journal in place (the `CLAUDE.md`/`AGENTS.md` analogue); `0 memory <edit>` (line 3320–3323) edits that file directly as the named-memory escape hatch. The Skills/Memory/Tools primitive formats are owned by **spec 027** (`027-agentic-primitives`); this CLI only writes through to them. |
| **Secrets** | referenced by name; resolved through a **secrets provider** | Constitution Principle 9; spec NFR-009. `0 env <list/add/rm/pull>` manages secret *references* in `ever.yml` and the target's env store (§70.1 line 4486); `0 connect <dsn>` references a DSN secret by name. Secrets MUST NOT be stored in `ever.yml`. |
| **Loop bounding** | eval-bar + **budget / tool-call / file-touch ceilings** | §38.2 (lines 3017–3018), §76.5 (lines 6199, 6218–6220): "a loop is bounded by an eval bar and a budget, so it cannot run away". `0 loop`/`0 goal` enforce the same caps as the self-improvement loop; a cap hit is "a traced event … not a silent failure" (line 6207). The CLI surfaces caps; the enforcement engine is the runtime (feature 003/013). |
| **Deploy / operational verbs (ops layer)** | thin pass-throughs to the **`DeployTarget`** provider (Nitro presets); detailed semantics owned by **spec 034** | §62 / Table 33 (lines 4449–4489), §70.1, §70.5: "the same binary whether you deploy to your own Node/Cloudflare target or to one-app.ever.co — only `0 link` and the deploy provider differ, both lines in `ever.yml`". The **full v2 ops set** `build/deploy/promote/rollback/alias/inspect/logs/env/link/`**`pull`**`/`**`domains`** mirrors the Vercel/Git idiom verbatim (§38 Table 20 line 3234–3257; spec FR-006/FR-029). v2 additions over the original list: **`0 pull`** (distinct from `0 link` — the `vercel link`/`vercel pull` split, §62 line 4465–4467), **`0 domains`** (custom-domain mgmt, §62 line 4477–4479), the env action set **`<ls\|add\|update\|rm\|pull\|run>`** (§38 Table 20 line 3234), and deploy flags **`--prebuilt`/`--target`** (§62 line 4453–4455). Promote/rollback are **instant alias re-points against the immutable `ever.output/` render — no rebuild** (§62 lines 4446–4448). The CLI carries these verbs in the tree; their behavior contract is **`034-cli-ops-verbs`**, which this feature does not re-specify. |
| **Telemetry** | OpenTelemetry (Appendix L.4) | Verb invocations (especially `loop`/`deploy`/`replay`) emit OTel spans; `0 logs --follow` streams render/runtime events (§15.1, §70.5). |
| **Testing** | **Vitest** unit tests (verb registration, flag parsing, journal append-order, dispatch routing) + **oclif command e2e** (`apps/cli` e2e tree, §65.3) | §65.3 Listing 15 (line 3252): `apps/cli` + `e2e end-to-end tests`. The load-bearing claims to test: deterministic one-shot exit codes (FR-002), journal append-on-teach ordering (FR-016), `0 why` read-only invariant (FR-015), plugin verb appears without rebuild (FR-028). [NEEDS CLARIFICATION: the design doc names no specific unit-test runner; Vitest chosen for substrate consistency with Vite 8, not from the doc.] |
| **Target / runtime profile** | Authoring binary runs on **Node 24**; the *deployed* site runs on any Nitro preset | Appendix L.5 (lines 3234–3240): "develop on Node, ship on any of the three"; "Vite does not yet bless Bun/Deno for `0 dev`". The `0` binary itself is a Node CLI; what it deploys is runtime-agnostic. |
| **Performance & constraints** | A recognised verb is a **deterministic one-shot**: one action, machine-readable output, status-code exit, **no interactive prompt** (FR-002). Bare-`0`'s register/branch decision is a cheap dispatch (no model call to decide *which* register). | §70.3 (lines 4690–4695): "Each does exactly one thing, exits with a status code, prints machine-readable output, and never opens a prompt." This is what lets "a GitHub Action, a cron, a Makefile, or another agent" call `0` headless (FR-030). |

**Key direct dependencies (with WHY):**

- `oclif` (+ `@oclif/core`, `@oclif/plugin-plugins`) — verb/topic routing, flag parsing, and the runtime plugin tree that lets a plugin add `0 <topic>:<cmd>` without a core rebuild (§70.4; Appendix L.4).
- `ink` (7) — the bare-`0` console surface; this feature only **launches** it (the console internals are feature 006) (§39; Appendix L.4).
- `@ever-zero/kernel` (workspace, feature 001) — resolves providers and loads/grants plugins; `0 add/remove` and `0 plugins` delegate manifest-read → install → wire to the kernel, never re-implementing plugin loading (§70.4 lines 4719–4760).
- `@ever-zero/core` (workspace, feature 002) — the `AgentProvider`, `GitProvider`, `DeployTarget`, `DataSource` typed sockets the verbs call through (imported as types) (§65.3 Listing 15).
- `@ever-zero/runtime` (workspace, feature 003) — render/build/tier/loop-bounding engine that `dev/build/watch/loop/eval/review/replay` drive; the CLI is the surface, the runtime is the engine.
- A YAML parser for `ever.yml` reads/writes (declarative, never executable) (Constitution Principle 1).

The CLI surface deliberately does **not** itself contain: the console tool loop, the shadow proxy, the scaffolder, the render pipeline, the model's diff-placement reasoning, or plugin-loading mechanics. Each is a separate feature the verb merely fronts.

## Constitution Check

| # | Principle | Status | Note |
|---|-----------|--------|------|
| 1 | Data repo is facts, never code | **PASS** | No teaching/authoring verb writes code. `fact/correct/forget` → content; `prefer/always/never/tone` → `.ever/instructions.md`; `connect` → `.ever/` + skill; config edits are declarative `ever.yml` diffs; the journal is "facts about how the site was taught … not code" (§38.1 line 2987). Spec NFR-001. The CLI never emits a hand-authored component (FR-011). **v2 strengthens this:** there is no `0 content update` field-write verb at all — editing content IS teaching (§24.4/§38.1), so the only direct-edit path is `0 memory <edit>` scoped to declarative guidance (`.ever/instructions.md`), and `0 import`/`0 validate` are data ingest / read-only check, never code. |
| 2 | Agent is the request handler, not codegen | **PASS** | Teaching verbs are "a prompt the model interprets" reached through `AgentProvider` (§38.1 line 2981); a verb is not a build-time codegen step. `dev/build/deploy` drive the runtime's request-time Agent, not a static emit. |
| 3 | Probabilistic planning, deterministic output | **PASS (boundary)** | The CLI performs no rendering. It guarantees the *operator* surface is deterministic (one-shot verbs, status codes, FR-002) and that teaching lands as a **reviewable diff** the runtime then projects deterministically (§24.4). The verb never opens a bypass to the projection/validation layer. |
| 4 | Cache-first | **NA** | Tiering/caching is runtime (feature 003). `build` warms caches and `deploy/promote/rollback` are alias re-points with no rebuild (§76.5 lines 6190–6193); the CLI exposes these but owns no cache logic. |
| 5 | No hallucinated facts — grounded | **PASS** | `0 why <url>` is **read-only by construction** and surfaces provenance — which facts/skills/data-source produced a render (§15.2; §70.5 line 4776; spec FR-015/NFR-006). Teaching verbs file grounded facts, never raw assertions. |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | The CLI introduces no iframe and no isolation escape. Plugin-contributed verbs run through the kernel's permission model (§70.4 line 4722) and the same policy gate as all plugin code; the CLI opens no bypass. |
| 7 | One source, every audience | **PASS** | Verb output is machine-readable (Markdown/JSON) so "another agent calls" the same surface a human does (§70.3 line 4692; spec FR-030) — one command surface, two consumers, no divergent artifacts. |
| 8 | Everything swappable except the fixed substrate | **PASS** | The fixed CLI substrate is "the oclif command tree, the kernel (`@ever-zero/kernel`), and the AI SDK tool loop" (§70.4 line 4720). Deploy target, Git host, model, and every contributed verb sit behind providers/plugins; none is baked into the CLI. Spec NFR-005. |
| 9 | Plugins install at runtime, never build-wired | **PASS** | `0 add` installs into `node_modules` + appends one line to `ever.yml`; the kernel discovers it on next load; the verb appears in `0 --help` with **no rebuild**; `0 remove` cleanly reverses it (§70.4 lines 4724–4763; spec FR-028). `0 env`/`0 connect` reference secrets by name (FR/NFR-009). |
| 10 | Self-improvement = reviewable, reversible commits | **PASS** | Every model-interpreted teaching verb appends to the journal as reviewable repo data (FR-016) and proposes a reviewable Git diff (FR-011). `0 replay` re-derives learned behaviour over a new model/kit (FR-020). `0 loop` is eval-gated and budget-bounded; a cap hit is observable, not silent (FR-017, NFR-004; §76.5). **v2:** `0 init` creates the journal; the read-only `0 validate` and the direct `0 memory <edit>` do not append a model-interpreted intent (so replay reconstructs only taught intents), yet `0 memory <edit>` still lands as an ordinary reviewable commit. Promote/rollback (ops layer, spec 034) are instant alias re-points for one-command reversibility. |
| 11 | Stable, crawlable URLs | **NA** | URL/routing stability is enforced by the render layer. `0 why <url>`/`0 inspect`/`0 alias` operate over stable URLs but the CLI sets no routing policy. |
| 12 | TypeScript first; one spec across languages | **PASS** | The whole surface ships as one TypeScript binary (`apps/cli`); the verb/journal/plugin contracts are authoritative and MUST NOT be forked by later Python/Rust runtimes. Spec NFR-010. |

**Violations / gates:** none. No principle is violated. The open items are clarifications (verb-outside-a-repo exit code; core-vs-plugin verb collision; `0 replay --model`/`--since` flag set; whether a top-level `0 sources` verb exists; `0 schedule` cadence grammar; `0 shadow promote` glob arity), not constitutional conflicts — see Complexity & Risks.

## Project Structure

Real paths this feature creates in the `ever` monorepo (per §65.3 Listing 15: `apps/cli  the 0 binary (oclif verbs) + the Ink agentic console`). This feature owns the **verb tree and dispatch**; the Ink console *implementation* under `console/` is stubbed here and filled by feature 006.

```
apps/cli/
  package.json                      # bin: { "0": "./bin/run.js" }; oclif config block (topics, plugins)
  bin/
    run.js                          # oclif entrypoint → dispatch
  src/
    index.ts                        # the 0 binary: register the default (bare) command + verb tree
    dispatch.ts                     # two-register decision: no verb → console branch; verb → one-shot
    base-command.ts                 # EverCommand base: machine-readable output, status-code contract,
                                    #   "never prompt" guard for one-shot verbs (FR-002)
    journal.ts                      # append-on-teach: ordered write to .ever/journal/ via GitProvider (FR-016)
    repo-context.ts                 # locate ever.yml/.ever/; "is this an Ever Zero repo?" gate (edge cases)
    commands/
      index.ts                      # bare `0`  → branch (Ever Zero repo → console; else → 011 scaffold/init/autodiscover)
      init.ts                       # 0 init  — in-place init (delegates to feature 011); ALSO the teaching facet:
                                    #   scaffolds .ever/instructions.md + journal (FR-005, FR-009c, §38.1 Table 30)
      # ── conventional project / deploy / ops (Vercel-parity; DETAILED SEMANTICS = spec 034) ──
      # (this tree carries the verbs; their behavior contract is 034-cli-ops-verbs, not re-specified here)
      dev.ts                        # 0 dev
      build.ts                      # 0 build
      deploy.ts                     # 0 deploy [--prod] [--prebuilt] [--target=<env>]   (v2 flags, §62)
      promote.ts                    # 0 promote <deployment>   — instant alias re-point, NO rebuild (§62)
      rollback.ts                   # 0 rollback [<deployment>] — instant revert, NO rebuild (§62)
      alias.ts                      # 0 alias <deployment> <domain>
      domains.ts                    # 0 domains  — custom-domain mgmt (v2 add, §62 Table 33)  ← NEW
      inspect.ts                    # 0 inspect <deployment> [--logs]  — provenance-rich (model/seed/cache-hit)
      logs.ts                       # 0 logs [--follow]  — provenance-rich Agent-render traces
      env.ts                        # 0 env <ls|add|update|rm|pull|run>  (v2 action set; secret refs, never values, FR/NFR-009)
      link.ts                       # 0 link   — bind data repo to hosted project
      pull.ts                       # 0 pull   — pull project settings + env into config (link/pull split, §62)  ← NEW
      # ── extension management (delegates to @ever-zero/kernel) ──
      add.ts                        # 0 add <name>      — install + wire ever.yml as a data diff (FR-007)
      remove.ts                     # 0 remove <name>   — uninstall + unwire (FR-007/FR-028)
      plugins.ts                    # 0 plugins <install|list|remove>  (oclif plugin mgmt, FR-008)
      # ── non-teaching data verbs (v2: NO `0 content update` — editing content IS teaching, §24.4) ──
      # PLANNED vs SHIPPED: the plan modeled `import.ts` as a top-level verb; the SHIPPED surface
      # instead exposes bulk ingest as `0 content import` under a SCOPED `content.ts` topic (below),
      # and a TOP-LEVEL `validate.ts`. There is no standalone `import.ts` in apps/cli/src/commands/.
      content.ts                    # 0 content <import|validate>  — SCOPED data topic (import ingest + read-only
                                    #   check); NO `content update` action (FR-009, FR-009a, FR-009d)  ← RETAINED, SCOPED
      validate.ts                   # 0 validate  — read-only schema/consistency check (FR-009a, NFR-006)  ← SHIPPED top-level
      memory.ts                     # 0 memory <edit>  — direct edit of .ever/instructions.md, the named-memory
                                    #   escape hatch (guidance only, NEVER content) (FR-009b, §38.1 Table 30)  ← SHIPPED
      agents.ts                     # 0 agents <list|create>  — manage .ever/agents/ sub-agents (FR-009e, §38.2)  ← SHIPPED
      migrate.ts                    # 0 migrate [<section>]  — detect→import→map→verify→cut over (FR-009f, feature 015)  ← SHIPPED
      # NOTE: `0 content` is RETAINED but SCOPED to import|validate (no `update`); editing content IS
      # teaching. The shipped reconciliation of the open import/validate surface-shape clarification
      # keeps BOTH the scoped `0 content` topic and a top-level `0 validate` (spec FR-009d).
      # ── teaching verbs (intent → model → reviewable diff; each appends to journal) ──
      teach/
        fact.ts                     # 0 fact "<text>"      → content        (FR-010, FR-011, FR-016)
        correct.ts                  # 0 correct "<text>"   → content
        forget.ts                   # 0 forget "<text>"    → content (retract)
        prefer.ts                   # 0 prefer "<text>"    → .ever/instructions.md
        always.ts                   # 0 always "<text>"    → .ever/instructions.md
        never.ts                    # 0 never "<text>"     → .ever/instructions.md
        tone.ts                     # 0 tone "<text>"      → .ever/instructions.md
        learn.ts                    # 0 learn <file|url>   → content + skills (FR-012)
        connect.ts                  # 0 connect <dsn>      → .ever/ + a skill  (FR-013, secret by name)
        goal.ts                     # 0 goal "<objective>" → state a loop objective (FR-014)
        why.ts                      # 0 why <url>          → read-only provenance (FR-015, NFR-006)
      # ── automation verbs ──
      loop.ts                       # 0 loop "<goal>"      — bounded autonomy (FR-017, NFR-004)
      workflow.ts                   # 0 workflow <name>    — run .ever/workflows/<name> (FR-018)
      schedule.ts                   # 0 schedule "<cmd>" <cadence>            (FR-019)
      replay.ts                     # 0 replay [--since <tag>] [--model <m>] [--kit <k>] [--fork <repo>] (FR-020/FR-033 — SHIPPED flag set)
      watch.ts                      # 0 watch                                  (FR-021)
      review.ts                     # 0 review                                 (FR-022)
      eval.ts                       # 0 eval                                   (FR-022)
      # ── adoption verbs (surface only; proxy/parity loop = feature 014) ──
      shadow/
        index.ts                    # 0 shadow <url>                           (FR-023)
        promote.ts                  # 0 shadow promote <route...>              (FR-024; glob arity = NEEDS CLARIFICATION)
      # ── platform / operational ──
      ui.ts                         # 0 ui   — present ONLY when dashboard plugin installed (FR-025)
      login.ts                      # 0 login                                  (FR-026)
      check.ts                      # 0 check
      config.ts                     # 0 config   — read/set ever.yml (FR-027)
      status.ts                     # 0 status   — what is live and where (FR-027)
    console/
      launch.ts                     # STUB: hands off to feature 006's Ink console (this plan only dispatches)
  test/
    dispatch.test.ts                # two-register decision; bare-0 branch table
    one-shot.test.ts                # FR-002: status codes, machine output, never-prompt guard
    journal.test.ts                 # FR-016: append-on-teach, in-order, all 10 teaching verbs
    why-readonly.test.ts            # FR-015: 0 why makes zero repo writes
    teaching-destination.test.ts    # FR-010: each verb lands in the stated place (content vs .ever/)
    plugin-verb.test.ts             # FR-028: contributed 0 <topic>:<cmd> appears in --help w/o rebuild; remove reverses
    e2e/
      verbs.e2e.ts                  # oclif command e2e over the full tree

docs/specs/005-cli-verbs/
  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    command-surface.ts              # the full verb tree as a typed catalog (verb → args/flags/register/destination)
    teaching-journal.schema.json    # a journal entry, as JSON Schema (ordered, append-only, replayable)
    cli-command.ts                  # the EverCommand base contract (one-shot output/exit/never-prompt; teaching append)
```

Notes:
- **`apps/cli` is the only package this feature creates code in.** Everything a verb *does* lives behind a provider or another feature's package; the CLI is the surface that routes to them.
- `create-ever-zero` (the scaffolder) is a **separate package** (feature 011); bare-`0` only *branches* to it in an empty directory (§70.1 line 4439; spec Out of Scope).
- `0 ui` is gated on the **optional** `ever-plugin-ui` being installed (`0 add ui`) — it is a runtime plugin verb, not a built-in (§71.5 lines 5031–5033; spec FR-025).
- **v2 cross-references (this feature carries the verbs; the deep behavior lives in sibling specs):** the **ops-verb semantics** for `deploy/promote/rollback/env/link/pull/logs/inspect/domains/alias` and the **console primitives** (`/plan`, `.ever/agents/`, hooks, `--profile`, `/mcp__…`, `/rewind`) are owned by **`034-cli-ops-verbs`** (the v2 delta over this feature + `006-cli-console`); the **Skills/Memory/Tools** primitive formats that `0 memory`/`0 init`/`0 connect`/`0 learn` write into are **`027-agentic-primitives`**; the **journal/replay** loop is **`013-self-improvement`**. The `domains.ts`/`pull.ts`/`memory.ts`/`import.ts`/`validate.ts` files above are the canonical registration points; their bodies delegate to the `DeployTarget` provider (ops) or to spec 034's contracts (console primitives), never re-implementing them.
- **No `0 content update`.** The v2 surface has no `0 content update` field-write verb (§24.4/§38.1) — content edits route through the `teach/` verbs. **Shipped reconciliation:** rather than deleting `content.ts` entirely (the plan's earlier intent), the shipped CLI **retains a SCOPED `content.ts`** exposing only `0 content <import|validate>` (bulk DATA ingest + read-only check, never `update`), AND adds a top-level `validate.ts`, `memory.ts` (guidance escape hatch), plus `agents.ts` and `migrate.ts`. The firm invariant — no `0 content update` — is upheld; only the file disposition differs from the plan sketch (spec FR-009d). See the spec's RESOLVED clarification on import/validate surface shape.

- **Shipped additive seams (apps/cli base).** The `EverCommand` base adds `requiresBoot` (read-only verbs skip kernel boot) and a universal `--profile <name>` overlay read from raw argv (FR-031/FR-032). The shipped `CommandContext` (kernel-bridge) carries `repo`/`resolved`/`journal`/`config`/`profile`/`log` with a nullable `agent`. The shipped `JournalEntry` adds `sideEffecting?` (excluded from replay). The package ships as name `"0"` with `bin: ./dist/bin/run.js`, and oclif's `topicSeparator` is a SPACE. None of these remove or break a planned contract; they are additive (documented in the spec's SHIPPED-STATE NOTEs).

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §38–§40, §70, Appendix L.4):

1. **Two-register dispatch** — bare `0` vs `0 <verb>`: how oclif's default (no-args) command branches to the console-or-scaffold decision while verb-typed invocations stay one-shot. (Decision: oclif default command + a `repo-context` gate; the branch logic is delegated to feature 011/006.)
2. **oclif as the routing/plugin substrate** — verbs, topic routing (`<topic>:<cmd>`), and `plugins:install` vs Clipanion/citty. (Decision: oclif, per Appendix L.4 / §70.4.)
3. **`0 add/remove` vs `0 plugins`** — the higher-level extension verb (reads the `ever` manifest, wires `ever.yml`) over the lower-level oclif plugin manager; both delegate to `@ever-zero/kernel`, neither re-implements loading. (§40, §70.4.)
4. **Teaching-verb-as-intent contract** — every teaching verb is a prompt to the `AgentProvider`, never a CRUD field write; output is a reviewable diff. How the verb constructs the intent and where the result is *declared* to land (content vs `.ever/`) without the CLI itself deciding placement (the model decides). (§38.1 lines 2980–2983.)
4a. **v2: content editing IS teaching — no `0 content update`** — confirm the surface exposes no content field-write verb; content changes route through `fact`/`correct`/`forget`/`learn`. Decide the surface shape of the two surviving non-teaching data verbs `0 import` / `0 validate` (top-level vs a residual `0 content` topic — open clarification) and that `0 memory <edit>` is the single guidance-only direct-edit escape hatch. (§24.4 lines 2391–2392; §38.1 Table 30 lines 3315–3333.)
4b. **v2: `0 init` / `0 memory` / `0 validate` placement** — `0 init` is one verb with an operator facet (FR-005: `.ever/` + `ever.yml`) and a teaching facet (FR-009c: `.ever/instructions.md` + journal); `0 memory <edit>` writes guidance directly (does not append a model-interpreted journal entry); `0 validate` is read-only. Decide the `0 memory` sub-action grammar (`<edit>` only?) and confirm `0 init` is a single verb, cross-referencing `011-scaffolder-init`, `027-agentic-primitives`, `034-cli-ops-verbs`. (§38.1 Table 30.)
5. **Journal append semantics** — ordered, append-only, one entry per teaching command, written through `GitProvider`; what an entry records (verb, intent text, timestamp, tag, resulting commit ref) so `0 replay` can re-run it. (§38.1 lines 2985–2995; §45 Listing 16.)
6. **`0 replay` flag set** — `--since <tag>` is in the tables; `--model <name>` appears only in a transcript (§71.4 line 5011). Decide whether `--model` is supported MVP and what `--since` tags reference. (Open clarification.)
7. **Loop/goal bounding** — how `0 loop`/`0 goal` express and enforce the eval-bar + budget/tool-call/file-touch ceilings, and how a cap hit is surfaced as a traced, non-silent event. (§38.2, §76.5.)
8. **Same-binary, both targets + v2 Vercel-parity ops set** — `deploy/promote/rollback/alias/inspect/logs/env/link/`**`pull`**`/`**`domains`** as thin pass-throughs to the `DeployTarget` provider; only `0 link` + the provider differ between self-host and hosted, both as `ever.yml` lines. v2 adds `0 pull` (link/pull split), `0 domains`, the env action set `<ls|add|update|rm|pull|run>`, and `--prebuilt`/`--target` flags; promote/rollback are instant alias re-points (no rebuild) against `ever.output/`. The **detailed contract for these is `034-cli-ops-verbs`** — this feature only registers them and defers to 034 for semantics. (§62 / Table 33; §70.5 lines 4777–4779.)
9. **`0 why` read-only invariant** — enforce by construction that the provenance verb opens no write path. (§15.2; §70.5.)
10. **Verb-outside-a-Ever Zero-repo behaviour** — the exit code/outcome when a non-scaffold verb runs where there is no `ever.yml`. (Open clarification.)
11. **Core-vs-plugin verb collision** — precedence rule between a core verb and a contributed `0 <topic>:<cmd>`. (Open clarification — the `:` namespace likely avoids collisions, but a flat plugin verb could clash.)

Each entry is written as **Decision / Rationale / Alternatives considered**, citing the design-doc section.

## Phase 1 — Design

- **`data-model.md`** — the entities of §38–§40/§70 as TS-ish interfaces: `EverCommand`/`Verb` (the one-shot contract), `Register` (verb vs console), `TeachingVerb` + `TeachingDestination` (content vs `.ever/`), `JournalEntry` (ordered, replayable), `LoopBudget` (eval-bar + ceilings), `Workflow`/`Schedule`, `ShadowSession`/`Promotion`, `ContributedVerb` (`<topic>:<cmd>`), plus validation rules (teaching is intent-not-CRUD, journal is append-only, `why` is read-only, secrets-by-name). **v2 additions:** the `TeachingVerbName` union gains `init` (scaffold guidance+journal); a `DirectEditVerb` for `memory <edit>` (guidance-only, no model-interpreted journal entry); a `DataVerb` for `import`/`validate` (`validate` read-only); and the ops-verb set documents `pull`/`domains` and the env action set — with the **explicit invariant that no `content`/`content update` verb exists** (editing content IS teaching). The ops-verb detailed shapes are owned by `034-cli-ops-verbs`.
- **`contracts/`**:
  - `command-surface.ts` — the full verb tree as a typed catalog: every verb with its args, flags, register, side-effect class (read-only / data-diff / deploy / autonomous), and (for teaching verbs) its declared destination. This is the machine-checkable form of §38 Table 20 / §38.1 Table 30 / §70.1's tables. **v2:** add `import`/`validate`/`memory`/`init`/`pull`/`domains`; **remove** the `content` (`update`) verb; mark `memory <edit>` as the only `data-diff` verb that is a direct (non-intent) edit and appends no journal entry, and `validate` as `read-only`.
  - `teaching-journal.schema.json` — JSON Schema for a `.ever/journal/` entry, proving the append-only/ordered/replayable shape (§38.1).
  - `cli-command.ts` — the `EverCommand` base contract: the one-shot output/exit/never-prompt guarantee, the teaching-append hook, and the read-only assertion for `why`.
- **`quickstart.md`** — how a developer exercises the feature once built: install the `0` binary; run a one-shot verb and assert machine output + exit code; run `0` bare and watch the register/branch decision; run each teaching verb and confirm it lands in the stated place **and** appends one ordered journal entry; run `0 replay` and confirm in-order re-run; assert `0 why` made zero writes; `0 add` a plugin and confirm its `0 <topic>:<cmd>` appears in `--help` with no rebuild, then `0 remove` reverses it; confirm `0 ui` is absent until the dashboard plugin is installed.

## Complexity & Risks

- **The two-register seam is load-bearing but thin.** Bare `0` must branch (console / scaffold / autodiscover / in-place-init) **without a model call to decide the register** — the decision is a cheap filesystem gate (`repo-context.ts`), and the branches themselves belong to features 006/011. Risk: this feature accidentally absorbing console or scaffold logic. Mitigation: `console/launch.ts` and the scaffold branch are stubs/hand-offs; the surface owns only dispatch.
- **Teaching verbs must not become CRUD (v2: no content escape hatch at all).** The constitution and §24.4/§38.1 are explicit: the verb states an *intent*, the **model** decides the change and proposes a diff. In v2 there is **no `0 content update` verb** — editing content IS teaching (§24.4 line 2391; §38.1 Table 30 line 3332). Risk: implementing `0 fact` as a direct field write, or reintroducing a content escape hatch. Mitigation: every teaching command routes through `AgentProvider`; the **only** direct-edit verb is `0 memory <edit>`, and it is scoped to durable guidance (`.ever/instructions.md`), never content — the contract marks it as such. `0 import`/`0 validate` are data ingest / read-only check, not field writes.
- **Journal ordering is the durability guarantee.** `0 replay` re-derives the whole site from the ordered intents (§38.1) — so a lost or reordered entry corrupts portability. Mitigation: append-only writes via `GitProvider`, one commit per model-interpreted teaching verb, `journal.test.ts` asserts strict order across all ten model-interpreted teaching verbs. The v2 non-appenders (`0 validate` read-only, `0 memory <edit>` direct, `0 init` creates) MUST NOT add a model-interpreted entry — the test asserts they append none.
- **`0 loop` denial-of-wallet.** An unbounded loop is a cost hazard (§76.5). The CLI must *refuse to start* an autonomous run without a budget and must surface a cap hit as a traced event (NFR-004). The enforcement engine is the runtime; the CLI's risk is failing to wire the caps through. Mitigation: `LoopBudget` is a required input to `loop`/`goal`, validated at the surface.
- **`0 ui` availability is conditional.** It must be *absent* from `--help` until `ever-plugin-ui` is installed (FR-025) — i.e. it is a contributed verb, not a built-in. Risk: shipping it as a core command. Mitigation: `ui` lives in the plugin, surfaced via the same runtime-plugin path as any `0 <topic>:<cmd>`.
- **Open clarifications (genuine doc gaps), routed to Governance, not blocking design:**
  - *Verb outside an Ever Zero repo* — exact outcome/exit code for a non-scaffold verb where no `ever.yml` exists is unspecified (spec edge case / Clarification 1).
  - *Core-vs-plugin verb collision* — precedence when a contributed verb name clashes with a core verb (spec Clarification 2).
  - *`0 replay --model` / `--since` semantics* — **RESOLVED in code (spec FR-033):** the shipped `replay.ts` accepts `--since`, `--model`, `--kit`, and `--fork` (the replay target triple); replay never auto-promotes and never re-runs `sideEffecting` entries. The `--since <tag>` reference vocabulary (journal tag vs Git tag vs date) remains the only open sub-question (carried on the journal-schema `tag` field).
  - *Top-level `0 sources` verb* — the doc exposes `/sources` only as an in-console slash command (§39.1/§70.5); binding a source is `0 connect <dsn>`. Whether a standalone `0 sources` verb is intended is unconfirmed (spec Clarification 4). **This plan does not create a `0 sources` verb.**
  - *`0 schedule` cadence grammar* — only `daily` is shown by example; the accepted cadence vocabulary (named / cron / interval) is not enumerated (spec Clarification 5).
  - *`0 shadow promote` arity* — **RESOLVED in code:** the shipped `shadow/promote.ts` is non-strict and takes **variadic** routes with globs allowed (`0 shadow promote /products /product/*`); mutation routes are filtered into `excludedMutations` and never promoted.
  - *v2 — stale §70.1 `0 content` row* — the §70.1 command table still lists `0 content <update/import/validate>` as "the literal escape hatch," contradicting §24.4/§38.1 ("there is no separate `0 content update` verb"). This plan follows the authoritative §24.4/§38.1: no `0 content update`; `0 import`/`0 validate` are top-level non-teaching data verbs; `0 memory <edit>` is the guidance-only escape hatch. The stale §70.1 row is a **design-text inconsistency to reconcile**, not a spec ambiguity (spec Clarification — "RESOLVED in v2").
  - *v2 — `0 import`/`0 validate` surface shape* — **RESOLVED in code (spec FR-009d):** the shipped CLI keeps a SCOPED `0 content <import|validate>` topic (bulk ingest via `0 content import`) AND a top-level `0 validate`; there is no standalone top-level `0 import`. The plan's earlier model of separate top-level `import.ts`/`validate.ts` was superseded by this reconciliation (the `0 content` topic name was retained for ingest). The no-`content update` invariant is upheld.
  - *v2 — `0 init` single-verb confirmation* — **RESOLVED in code (spec FR-009c):** the shipped `init.ts` is a SINGLE verb with both effects (adds `.ever/` + minimal `ever.yml` AND scaffolds `instructions.md` + journal via `RepoMemoryOps.init()`), and it is idempotent.
  - *v2 — Vercel-parity ops semantics* — the detailed behavior (env action set, `link`/`pull` split, `--prebuilt`/`--target`, no-rebuild promote/rollback, provenance-rich logs/inspect, retention windows) is owned by **`034-cli-ops-verbs`**, which carries its own open questions; this plan defers to 034 and only registers the verbs.

## Progress

- [ ] Spec read; all FR/NFR traced to design-doc sections or constitution principles
- [ ] Phase 0 research complete (`research.md`) — 13 decisions recorded with rationale + alternatives (incl. v2 decisions 4a/4b: no `0 content update`, init/memory/validate placement)
- [ ] Constitution Check passed (no unjustified violations; Principles 1, 8, 9, 10 explicitly honored)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [ ] Two-register dispatch proven: bare `0` branches without a model call; verbs stay one-shot
- [ ] One-shot contract proven: status codes, machine output, never-prompt guard (FR-002)
- [ ] Journal append-on-teach proven in-order across all ten model-interpreted teaching verbs; `validate`/`memory`/`init` append none (FR-016)
- [ ] Teaching-verb-as-intent honored: **no `0 content update` verb** (content editing IS teaching); the only direct-edit verb is `0 memory <edit>` (guidance only), and `0 import`/`0 validate` are non-teaching data ops
- [ ] Vercel-parity ops set (`env/link/pull/promote/rollback/logs/inspect/domains/alias`) present in the tree and cross-referenced to `034-cli-ops-verbs` (not re-specified)
- [ ] `0 why` (and `0 validate`) read-only invariant proven (zero repo writes)
- [ ] `0 loop`/`0 goal` refuse to start without an eval-bar + budget; cap hits are traced, not silent
- [ ] Contributed `0 <topic>:<cmd>` appears in `--help` with no rebuild; `0 remove` reverses it (FR-028)
- [ ] `0 ui` absent until `ever-plugin-ui` is installed
- [ ] All `[NEEDS CLARIFICATION]` items (incl. the v2 items: stale §70.1 `0 content` row, `import`/`validate` shape, single `0 init`, ops semantics deferred to 034) routed to Governance before implementation
- [ ] No vendor dependency baked into `apps/cli` beyond the fixed substrate (oclif + Ink + kernel)
