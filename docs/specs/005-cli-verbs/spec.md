# Feature Specification: The 0 CLI command surface (oclif + teaching)

**Feature Key**: `005-cli-verbs` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §38 / Table 20 (the conventional command surface, the full ops set), §38.1 / Table 30 (teaching verbs incl. `0 init` / `0 memory` / `0 validate`; "there is no separate `0 content update` verb"), §38.2 (loops, journal, sub-agents), §39 / §39.1 (agentic console & slash commands), §40 / §70.4 (CLI extended at runtime), §24.4 (editing content IS teaching — no `0 content update`), §24.5 (the `0` agentic TUI), §24.6 / §71.3 (shadow mode), §24.7 (in-place init & autodiscovery), §62 / Table 33 (environments, previews & the ops CLI — `env`/`link`/`pull`/`promote`/`rollback`/`logs`/`inspect`/`domains`/`alias`), §70.1 (the complete command surface), §70.3 (two registers), §70.5 (operational surface), §71.4 (day-to-day teaching & `0 replay`), §76.5 (budgets/caps bounding `0 loop`), Appendix L (MVP stack — CLI = oclif + Ink)

> **v2 delta note.** This spec is the **base** `0` verb surface. The full **ops layer** (the deployment-lifecycle verbs `env`/`link`/`pull`/`promote`/`rollback`/`logs`/`inspect`/`domains`/`alias`, the three-environment model, and `--prebuilt`/`--target` deploy flags) plus the **post-2024 console primitives** (`/plan` mode, `.ever/agents/` sub-agents, console hooks, `--profile`, `/mcp__<server>__<prompt>`, `/rewind`) are detailed in **[034-cli-ops-verbs](../034-cli-ops-verbs/spec.md)**, the v2 delta over this spec and [006-cli-console](../006-cli-console/spec.md). The memory/skills/tools primitives that `0 memory` and `0 init` write into are specified in **[027-agentic-primitives](../027-agentic-primitives/spec.md)**. The teaching journal & replay loop is **[013-self-improvement](../013-self-improvement/spec.md)**. This spec carries the **canonical command tree** (so the verbs resolve here) and cross-references 034/027/013 for their deep behavior rather than re-specifying it.

## Summary

The `0` binary is a single command-line entry point with two registers: typed with a verb (`0 build`, `0 deploy`) it is a deterministic, scriptable framework CLI; typed bare (`0`) it opens the agentic teaching console. This feature specifies the complete verb surface — conventional project/deploy verbs deliberately mirrored on the Vercel/Git idiom (the full ops set `env`/`link`/`pull`/`promote`/`rollback`/`logs`/`inspect`/`domains`/`alias`, detailed in [034-cli-ops-verbs](../034-cli-ops-verbs/spec.md)), plus the novel teaching verbs (`fact`, `correct`, `forget`, `prefer`, `always`, `never`, `tone`, `learn`, `connect`, `goal`, `init`, `memory`, `validate`, `why`), automation verbs (`loop`, `workflow`, `schedule`, `watch`, `replay`), and adoption verbs (`shadow <url>`, `shadow promote`). Across every teaching verb the operator states an intent and the model decides what changes in the data repo of facts — the human coaches, the model edits — and every teaching intent is appended in order to a replayable journal so the site's learned behaviour is portable across models. **Editing content IS teaching**: a fact lands via `0 fact`/`0 correct`/`0 forget`/`0 learn`, never a separate `0 content update` field-write — there is no such verb (§24.4, §38.1). The two non-teaching data on-ramps that remain are `0 import` (ingest external sources — shipped as `0 content import` under a scoped `0 content <import|validate>` topic, see FR-009d) and `0 validate` (read-only schema/consistency check, shipped as a top-level verb); `0 memory <edit>` is the explicit, named escape hatch for editing the durable guidance file directly, and `0 init` scaffolds `.ever/instructions.md` + the journal in place. The shipped surface also adds `0 agents <list|create>` (FR-009e) and `0 migrate [<section>]` (FR-009f).

## User Scenarios & Testing

### Primary user story

A site owner manages and teaches an Ever Zero site entirely through the `0` binary. For shipping and operations they reach for conventional verbs whose names and shapes already live in their fingers (`0 build`, `0 deploy --prod`, `0 promote`, `0 rollback`, `0 logs`, `0 env`, `0 link`, `0 pull`, `0 domains`) so the operational surface feels like nothing new — named like the Vercel CLI they already drive in CI (the full ops layer is detailed in [034-cli-ops-verbs](../034-cli-ops-verbs/spec.md)). For authoring they teach the model the way they would onboard a teammate — `0 fact "SF headcount is 200 now"`, `0 correct "we no longer ship to CA"`, `0 tone "warm, plain-spoken"` — and the model works out what to change in the repo and proposes a reviewable diff. Editing content is itself a teaching command: to raise the SF headcount they say `0 fact "the SF office headcount is now 240"`, never edit a field — there is no `0 content update` verb. When they want to scaffold the durable guidance file they run `0 init`; to hand-edit that guidance directly they use the named escape hatch `0 memory <edit>`; and to check the repo is consistent with its schemas they run the read-only `0 validate`. When a change is under-specified they open the console with bare `0` and watch the preview resolve; when they can name the exact change they use a verb. Because teaching verbs are scriptable and headless, a team that prefers code review can keep all authoring inside pull requests and CI, never opening the console.

### Acceptance Scenarios

1. **Given** the `0` binary, **When** the operator types a recognised verb (e.g. `0 build`), **Then** it runs as a deterministic, scriptable one-shot: it does exactly one thing, prints machine-readable output, exits with a status code, and never opens an interactive prompt.

1a. **Given** an operator who knows the Vercel CLI, **When** they run the deployment-lifecycle verbs `0 env` / `0 link` / `0 pull` / `0 promote` / `0 rollback` / `0 logs` / `0 inspect` / `0 domains` / `0 alias`, **Then** each is named like its Vercel analogue (so muscle memory and CI snippets port with zero translation), and `0 promote`/`0 rollback` re-point an alias at an existing immutable render with **no rebuild / no re-render**; the full semantics of this ops layer are specified in [034-cli-ops-verbs](../034-cli-ops-verbs/spec.md) (§38 Table 20, §62 Table 33).

2. **Given** a directory, **When** the operator types bare `0`, **Then** the agentic teaching console opens if the directory already holds an Ever Zero repo, and otherwise the command branches on what the directory holds: an empty directory triggers the new-repo scaffold flow, a directory with existing content grounds the site in that content (autodiscovery), and a detected existing app offers in-place init.

3. **Given** an existing repo that is not an Ever Zero repo, **When** the operator runs `0 init`, **Then** Ever Zero is initialized in place in the current repo (adds a `.ever/` folder and a root `ever.yml`) without scaffolding a separate new repository and without altering the existing app.

4. **Given** any teaching verb (`0 fact`, `0 correct`, `0 forget`, `0 prefer`, `0 always`, `0 never`, `0 tone`, `0 learn`, `0 connect`, `0 goal`), **When** the operator runs it with an intent string, **Then** the system interprets the intent and proposes a reviewable change to the data repo — facts/corrections/forgets land in content, while preferences/rules/prohibitions/tone land in durable guidance under `.ever/` — and never writes a hand-authored component.

4a. **Given** the operator wants to change a fact already on the site (e.g. raise the SF headcount), **When** they look for a way to edit it, **Then** the supported path is a teaching command (`0 fact`/`0 correct`/`0 forget`/`0 learn`) — there is **no** `0 content update` verb; editing content IS teaching, and the model locates the relevant data and proposes a diff (§24.4, §38.1 Table 30).

4b. **Given** a repo being onboarded, **When** the operator runs `0 init`, **Then** it scaffolds `.ever/instructions.md` + the teaching journal in place (the `CLAUDE.md` / `AGENTS.md` analogue), so the durable-guidance surface exists; this is the teaching-verb facet of in-place init (distinct from `create-ever-zero`'s new-repo scaffold; see also Acceptance #3).

4c. **Given** the operator wants to hand-edit durable guidance rather than coach the model, **When** they run `0 memory <edit>`, **Then** the named-memory escape hatch opens `.ever/instructions.md` for a direct edit — the explicit, non-model edit path both vendor CLIs make first-class — while the default authoring path remains *teach, the model edits* (§38.1 Table 30; [027-agentic-primitives](../027-agentic-primitives/spec.md)).

4d. **Given** a data repo, **When** the operator runs `0 validate`, **Then** it checks the repo against its schemas and flags stale or contradictory facts and makes **no** change to the repo (read-only by construction); and `0 import <source>` ingests external sources as the only other non-teaching data on-ramp (§38 Table 20, §38.1 Table 30). *(Shipped: `0 validate` is a top-level verb; the ingest on-ramp shipped as `0 content import <source>` under the scoped `0 content <import|validate>` topic — see FR-009d.)*

5. **Given** any teaching verb is run, **When** it completes, **Then** that intent is appended, in order, to the teaching journal under `.ever/journal/` as reviewable repo data.

6. **Given** a populated teaching journal, **When** the operator runs `0 replay` (optionally `--since <tag>`), **Then** the recorded teaching intents are re-run in order over the current model and kit, reconstructing the site's learned behaviour.

7. **Given** a render URL, **When** the operator runs `0 why <url>`, **Then** the system explains that render's provenance (which facts, guidance, and data source produced it) and makes no change to the repo (read-only by construction).

8. **Given** a goal expressed as `0 loop "<goal>"`, **When** the loop runs, **Then** it works autonomously toward the goal and stops when it hits an eval-quality bar or a budget/tool-call/file-touch ceiling, so it cannot run away in quality or cost.

9. **Given** a named routine in `.ever/workflows/`, **When** the operator runs `0 workflow <name>`, **Then** the defined deterministic multi-step routine executes in order.

10. **Given** a teaching/refresh command and a cadence, **When** the operator runs `0 schedule "<cmd>" <cadence>`, **Then** that command is registered to run on the stated cadence.

11. **Given** a working repo, **When** the operator runs `0 watch`, **Then** the site regenerates as the repo or a connected source changes.

12. **Given** a live origin site, **When** the operator runs `0 shadow <url>`, **Then** Ever Zero fronts the origin as a transparent reverse proxy that serves the real site unchanged while privately learning an Ever Zero copy from observed traffic, exposed on an owner-only domain.

13. **Given** a shadowed origin where a route has cleared its parity bar, **When** the operator runs `0 shadow promote <route>`, **Then** that route is cut over to be served by Ever Zero with the origin remaining as fallback; side-effecting (mutation) routes are never cut over by replay.

14. **Given** an extension is installed via `0 add <name>`, **When** the operator runs `0 --help`, **Then** any verbs the extension contributes appear in the command tree without any rebuild of the core, and `0 remove <name>` cleanly reverses the addition.

15. **Given** the `0 ui` verb, **When** the operator runs it, **Then** the optional dashboard plugin opens in a browser backed by the workspace repo — and `0 ui` is available only when the dashboard plugin has been installed (it is an optional, runtime-installable plugin, not a built-in).

16. **Given** `0 login`, **When** the operator runs it, **Then** they authenticate to the hosted platform or a configured Git host; the same binary is used whether deploying to a self-owned target or the hosted platform.

17. **Given** an Ever Zero repo, **When** the operator runs `0 agents list`, **Then** it returns a deterministic, machine-readable listing of the specialist sub-agents under `.ever/agents/` (no prompt), and `0 agents create <name> --description <d> --tools <t,t>` writes a new agent file with a scoped tool set as a reviewable data diff (FR-009e, §38.2).

18. **Given** a detected Next/Astro/CMS app, **When** the operator runs `0 migrate [<section>]`, **Then** it runs the detect → import → map → verify → cut-over flow and writes only confirmed FACTS (skill + tool declaration, markup-free schema, name-only env references), upholding the invariant that **zero application code** is written (`appCodeLines: 0`); the bare-`0` "detected-app" branch offers this alongside in-place `0 init` (FR-009f, feature 015).

19. **Given** any verb, **When** the operator passes `--profile <name>`, **Then** the command applies that declarative profile overlay on top of `ever.yml` (secrets stay by name) without the verb having to declare the flag, and the verb still behaves as a one-shot (FR-031).

### Edge Cases

- Running a verb in a directory that is not an Ever Zero repo (and is not an in-place-init candidate): the system must give a clear outcome rather than silently failing. **Shipped (de-facto resolution):** non-scaffold verbs return `{ error: "not-an-ever-repo", hint: "run \`0 init\` first" }` with **exit code 2** (a clear machine-readable error, never a silent failure). [NEEDS CLARIFICATION (governance ratification only): confirm exit code 2 as the canonical "not an Ever Zero repo" code across all verbs; the shape (error + non-zero exit) is already met.]
- `0 shadow` on routes that are mutations (side-effecting POSTs, e.g. `/cart`): these are never learned by replay and never cut over; they stay on the origin or must become an explicitly authored tool.
- `0 shadow` on personalised/authenticated responses: these must be bucketed by visitor class and stripped of PII before anything enters the repo.
- `0 loop` reaching its budget or eval-bar ceiling before the goal is met: it must stop and surface that it stopped, not continue spending.
- A teaching verb whose intent is ambiguous about where the change belongs: the model decides placement and proposes a diff for review rather than guessing destructively.
- `0 forget` retracting knowledge that is referenced elsewhere: the change is proposed as a reviewable diff so downstream impact is visible.
- An operator reaching for a direct content field-write (`0 content update`): there is no such verb — the system MUST direct the change through teaching (`0 fact`/`0 correct`/`0 forget`/`0 learn`); only `0 memory <edit>` (guidance) and `0 import`/`0 validate` (non-teaching data on-ramps) remain.
- `0 memory <edit>` editing guidance that a later teaching command (`0 prefer`/`0 always`) would also touch: both land as reviewable Git diffs to `.ever/instructions.md`; the direct edit does not append a model-interpreted journal entry, so a replay reconstructs only the taught intents (the hand-edit is captured as an ordinary commit).
- `0 validate` finding a contradiction (e.g. a fact that conflicts with a connected source): it reports read-only and proposes nothing — resolution is a separate teaching command.
- A plugin-contributed verb that collides with a core verb name. [NEEDS CLARIFICATION: collision/precedence rule between core verbs and plugin-contributed `<topic>:<cmd>` verbs is not specified.]

## Requirements

### Functional Requirements

- **FR-001**: The system MUST expose a single binary, `0`, that operates in two registers — verb-typed (deterministic, scriptable framework CLI) and bare (the agentic teaching console) — over the same `ever.yml`, data repo, and Agent.

- **FR-002**: When invoked with a recognised verb, the system MUST behave as a deterministic one-shot: do exactly one thing, print machine-readable output, exit with a status code, and never open an interactive prompt.

- **FR-003**: When invoked bare (`0`) in an existing Ever Zero repo, the system MUST open the agentic teaching console.

- **FR-004**: When invoked bare (`0`), the system MUST branch on directory contents: an empty directory MUST trigger the new-repo scaffold flow; a directory already holding content MUST autodiscover and ground the site in that content; a detected existing app MUST offer in-place init.

- **FR-005**: The system MUST provide `0 init`, which initializes Ever Zero in place in the current repo (adds `.ever/` and a root `ever.yml`) without scaffolding a separate new repository and without modifying the existing app, unless the operator explicitly requests a new repository.

- **FR-006**: The system MUST provide the conventional project/deploy/ops verbs `0 dev`, `0 build`, `0 deploy [--prod] [--prebuilt] [--target=<env>]`, `0 promote <deployment>`, `0 rollback [<deployment>]`, `0 alias <deployment> <domain>`, `0 inspect <deployment>`, `0 logs [--follow]`, `0 env <ls|add|update|rm|pull|run>`, `0 link`, `0 pull`, and `0 domains`, each named and shaped to match the Vercel/Git CLI idiom it replaces (the full ops set per §38 Table 20 / §62 Table 33). The **detailed semantics** of these ops verbs — conventional verb names, the three-environment model, per-environment Agent/model selection, the `link`/`pull` split, provenance-rich `logs`/`inspect`, and the instant-alias-re-point (no-rebuild) contract of `promote`/`rollback` against the immutable `ever.output/` render — are specified in **[034-cli-ops-verbs](../034-cli-ops-verbs/spec.md)** (the v2 ops delta); this spec carries the verbs in the canonical command tree and cross-references 034 for their behavior.

- **FR-007**: The system MUST provide `0 add <name>` to install and configure an extension (provider or contribution) at runtime, and `0 remove <name>` to uninstall an extension and unwire its `ever.yml` entry.

- **FR-008**: The system MUST provide `0 plugins <install|list|remove>` for lower-level management of third-party command plugins.

- **FR-009**: The system MUST NOT provide a `0 content update` verb. Editing content **is** teaching (§24.4, §38.1 Table 30): a content change is expressed as a teaching command (`0 fact` / `0 correct` / `0 forget` / `0 learn`) that the model resolves to a reviewable data diff — there is no direct field-write escape hatch for content. The two non-teaching data on-ramps that remain are `0 import <source>` (ingest external sources into the repo) and `0 validate` (read-only check of the repo against its schemas). The explicit direct-edit escape hatch is scoped to **durable guidance only**, via `0 memory <edit>` (FR-009b), not to content.

- **FR-009a**: The system MUST provide `0 validate`, which checks the data repo against its schemas and flags stale or contradictory facts, and is **read-only by construction** — it MUST NOT mutate the repo and MUST NOT append a journal entry (§38 Table 20, §38.1 Table 30).

- **FR-009b**: The system MUST provide `0 memory <edit>`, the named-memory escape hatch that edits the durable guidance file `.ever/instructions.md` directly (the `CLAUDE.md` / `AGENTS.md` analogue both vendor CLIs make first-class). This is the **only** sanctioned direct, non-model edit path, and it is scoped to guidance under `.ever/`, never to content; the default authoring path remains *teach, the model edits* (§38.1 Table 30; cross-ref [027-agentic-primitives](../027-agentic-primitives/spec.md), [034-cli-ops-verbs](../034-cli-ops-verbs/spec.md)).

- **FR-009c**: The system MUST provide `0 init`, which scaffolds `.ever/instructions.md` + the teaching journal in place (the durable-guidance / memory bootstrap). This is the teaching-verb facet of in-place init and is consistent with FR-005 (the in-place `0 init` that also adds `.ever/` and root `ever.yml`); the two describe the same verb from the operator (FR-005) and teaching (this FR) angles (§38.1 Table 30, §24.7). **Shipped (v2):** `0 init` is realized as a SINGLE verb with both effects (it adds `.ever/` + a minimal `ever.yml` AND scaffolds `instructions.md` + the journal), and it is **idempotent** — re-running on an already-initialized repo reports "already an Ever Zero repo" and leaves it untouched (resolves the open clarification on one-`init`-vs-two).

- **FR-009d (Shipped surface shape — RESOLVED clarification)**: The two non-teaching data on-ramps `import` and `validate` are realized in the shipped CLI as: (a) a **scoped `0 content <import|validate>` topic** that retains the design's `0 content` name but exposes **only** `import` and `validate` (there is **no** `content update` action), and (b) a **top-level `0 validate`** verb (read-only, with a non-zero exit when it finds problems so it gates CI). There is **no** standalone top-level `0 import` verb — bulk ingest is `0 content import <source>`. This resolves the open clarification on whether `import`/`validate` are top-level vs namespaced (the code chose to keep BOTH the scoped `0 content` topic and a top-level `0 validate`); the firm invariant that **no `0 content update` field-write exists** (FR-009/NFR-002) is unchanged.

- **FR-009e (Specialist sub-agents — `0 agents`)**: The system provides `0 agents <list|create>` to manage specialist sub-agents stored under `.ever/agents/` (the `0` one-shot facet of the console's sub-agent primitive, §38.2). `0 agents list` is a deterministic, CI-safe one-shot listing; `0 agents create <name> --description <d> --tools <t,t>` writes an agent file with a scoped tool set as a reviewable data diff. The console-side sub-agent behavior and the `.ever/agents/` file format are owned by [006-cli-console](../006-cli-console/spec.md) / [034-cli-ops-verbs](../034-cli-ops-verbs/spec.md) / [027-agentic-primitives](../027-agentic-primitives/spec.md); this spec carries the `0 agents` verb in the canonical tree.

- **FR-009f (Source migration — `0 migrate`)**: The system provides `0 migrate [<section>]`, which runs the detect → import → map → verify → cut-over flow over an existing Next/Astro/CMS site, writing only confirmed FACTS to the data repo (data access → a skill + a tool declaration; component shapes → markup-free schema; env vars → name-only references; mutation endpoints → author-confirmed tools), with the invariant that a migration writes **zero application code** (`appCodeLines: 0`). The detailed migration orchestrator is owned by **[015-migration](../015-migration/spec.md)**; this spec carries the `0 migrate` verb in the canonical command tree (it is the verb the bare-`0` "detected-app" branch offers alongside in-place `0 init`).

- **FR-010**: The system MUST provide the teaching verbs that record an intent the model interprets, where each lands the result in the stated place in the repo:
  - `0 fact "<text>"` — files a fact into content;
  - `0 correct "<text>"` — fixes a wrong belief in the relevant content;
  - `0 forget "<text>"` — retracts stale knowledge from content;
  - `0 prefer "<text>"` — records a soft preference into `.ever/instructions.md`;
  - `0 always "<text>"` — records a hard rule into `.ever/instructions.md`;
  - `0 never "<text>"` — records a prohibition into `.ever/instructions.md`;
  - `0 tone "<text>"` — records the rendering voice into `.ever/instructions.md`.

- **FR-011**: For every teaching verb, the system MUST treat the input as an intent the model interprets (deciding what to change and where), and MUST propose the change as a reviewable diff to the data repo — never as a hand-authored component and never as a hardcoded field write.

- **FR-012**: The system MUST provide `0 learn <file|url>`, which ingests a document or site as durable knowledge, landing in content plus skills.

- **FR-013**: The system MUST provide `0 connect <dsn>`, which binds a live data source so facts stay fresh, landing in `.ever/` plus a skill.

- **FR-014**: The system MUST provide `0 goal "<objective>"`, which states an objective for the autonomous loop to pursue.

- **FR-015**: The system MUST provide `0 why <url>`, which explains a render's provenance and is read-only by construction — it asks the model to explain and MUST NOT change the repo.

- **FR-016**: The system MUST append every model-interpreted teaching command (every `fact`, `correct`, `forget`, `prefer`, `always`, `never`, `tone`, `learn`, `connect`, `goal`), in order, to the teaching journal under `.ever/journal/` as reviewable repo data (the ordered, replayable record; see [013-self-improvement](../013-self-improvement/spec.md)). The read-only `0 validate` MUST NOT append (it mutates nothing). `0 init` **creates** the journal in place rather than appending to it. The direct-edit `0 memory <edit>` MUST NOT append a model-interpreted intent (it is the named escape hatch, not an interpreted teaching command); its edit is still a reviewable Git diff to `.ever/instructions.md`.

- **FR-017**: The system MUST provide `0 loop "<goal>"`, which works autonomously toward a goal until a stop bar (an eval-quality bar or a budget) is reached, and MUST be bounded by a budget plus tool-call and file-touch ceilings so it cannot run away in quality or cost.

- **FR-018**: The system MUST provide `0 workflow <name>`, which runs a defined deterministic multi-step routine from `.ever/workflows/`.

- **FR-019**: The system MUST provide `0 schedule "<cmd>" <cadence>`, which registers a teaching/refresh command to run on a stated cadence.

- **FR-020**: The system MUST provide `0 replay [--since <tag>]`, which re-runs the teaching journal, in order, over the current model and kit to reconstruct or port the site's learned behaviour. The shipped flag set adds `--model`/`--kit`/`--fork` target selectors (see FR-033, which resolves the earlier open question about `--model`); replay never auto-promotes and never re-runs side-effecting entries.

- **FR-021**: The system MUST provide `0 watch`, which regenerates the site as the repo or a connected source changes.

- **FR-022**: The system MUST provide `0 review` (self-improvement review pass) and `0 eval` (golden evals) as one-shot verbs.

- **FR-023**: The system MUST provide `0 shadow <url>`, which fronts a live origin as a transparent reverse proxy serving the real site unchanged while privately learning an Ever Zero copy from observed traffic, exposed on an owner-only domain.

- **FR-024**: The system MUST provide `0 shadow promote <route>`, which cuts a route over to be served by Ever Zero with the origin retained as fallback, and MUST NOT cut over side-effecting (mutation) routes via replay.

- **FR-025**: The system MUST provide `0 ui`, which opens the optional dashboard plugin in a browser backed by the workspace repo; `0 ui` is available only when the dashboard plugin has been installed at runtime (it is an optional plugin, not a built-in).

- **FR-026**: The system MUST provide `0 login`, which authenticates the operator to the hosted platform or a configured Git host, using the same binary regardless of deploy target.

- **FR-027**: The system MUST provide the diagnostic/operational verbs `0 check`, `0 config`, and `0 status` for diagnostics, reading or setting `ever.yml`, and reporting what is live and where.

- **FR-028**: The system MUST allow extensions to contribute new verbs of the form `0 <topic>:<cmd>` that appear in the command tree (and `0 --help`) the moment the plugin is installed, with no rebuild of the core, and MUST allow `0 remove` to cleanly reverse the addition.

- **FR-029**: The conventional operator verbs that run in CI (`build`, `deploy`, `promote`, `rollback`, `env`, `logs`, `inspect`, `alias`, plus the v2 additions `link`, `pull`, `domains`) MUST keep the same names and shapes as the Vercel/Git tools they replace, so the operational surface introduces no new idiom (the deliberate-boredom principle: §70.1 "Why the ops verbs are conventional"). The behavior contract for these ops verbs is owned by [034-cli-ops-verbs](../034-cli-ops-verbs/spec.md).

- **FR-030**: Teaching verbs MUST be runnable headless (non-interactive) so that authoring, evaluation, and deployment can be driven entirely from pull requests, cron, CI, or another agent without ever opening the console.

- **FR-031 (Universal `--profile` overlay — Shipped seam)**: Any verb accepts a `--profile <name>` flag (read from raw argv by the command base, so a verb need not redeclare it). A selected profile applies a declarative overlay on top of `ever.yml` when the command context is built; the overlay is declarative and secrets stay referenced by name (NFR-009). This is the `0` surface of the post-2024 `--profile` primitive whose detailed semantics are owned by [034-cli-ops-verbs](../034-cli-ops-verbs/spec.md).

- **FR-032 (Boot-skipping capability guard — Shipped seam)**: Read-only / no-provider verbs (e.g. `0 validate`, `0 memory`, `0 init`, `0 check`, `0 status`, `0 config`) MAY skip booting the kernel/AgentProvider (a `requiresBoot = false` capability guard on the command base), so they run without resolving any provider. This is an additive performance/capability seam and does not change any verb's observable contract (still one-shot, machine-readable, status-code exit, never prompts — FR-002).

- **FR-033 (Replay target triple — RESOLVED clarification)**: `0 replay` accepts, in addition to `--since <tag>`, the target-selector flags `--model <name>`, `--kit <name>`, and `--fork <repo>` (the replay target triple `{ model?, kit?, forkRepo? }`; an omitted field defaults to the current config). This resolves the open question on whether `--model` is part of the supported flag set (it is — §71.4). Replay MUST re-run the journalled intents in original order, MUST NOT auto-promote, and MUST NOT re-run side-effecting entries (those marked `sideEffecting` are reported as skipped, never re-executed — see the journal `sideEffecting` field).

### Non-Functional Requirements & Constraints

- **NFR-001 (Facts, not code — Constitution §1)**: No teaching or authoring verb may write code into the data repo. Teaching verbs land facts in content and guidance in `.ever/`, configuration stays declarative YAML (`ever.yml`), and the repo MUST read like a description of the business, not a codebase.

- **NFR-002 (Coach, the model edits — §13/§24.4)**: Every teaching verb states an intent; the model decides the change and proposes a reviewable diff. The CLI MUST NOT expose **content** editing as a direct CRUD field write — editing content IS teaching, and there is **no** `0 content update` verb (§24.4, §38.1 Table 30). The single sanctioned direct-edit escape hatch is `0 memory <edit>`, and it is scoped to **durable guidance** (`.ever/instructions.md`) only — never to content. `0 import` and `0 validate` are non-teaching data operations (ingest / read-only check), not content field writes.

- **NFR-003 (Reviewable, reversible, journalled — Constitution §10)**: Changes produced by teaching verbs MUST be reviewable Git diffs, and the teaching journal MUST be versioned repo data so the learned behaviour is portable and replayable across models and kits.

- **NFR-004 (Bounded autonomy — Constitution §10, §76.5)**: `0 loop` and any autonomous run MUST be bounded by an eval bar plus budget/tool-call/file-touch ceilings; autonomy MUST be opt-in and MUST NOT override the determinism or safety layer. A cap hit MUST be observable, not a silent failure.

- **NFR-005 (Runtime plugins, never build-wired — Constitution §9, §8)**: Verbs, console tools, and slash commands that extensions add MUST be loaded and resolved at install time through the plugin system, with no core change or rebuild; the fixed CLI substrate is the oclif command tree, the kernel, and the AI-SDK tool loop.

- **NFR-006 (Provenance & read-only inspection — Constitution §5)**: `0 why` MUST be read-only by construction and surface which facts, skills, and data sources produced a render; it MUST NOT change the repo. The same read-only-by-construction invariant MUST hold for `0 validate` (schema/consistency check) and `0 inspect`/`0 logs` (provenance-rich deployment introspection): none may mutate the repo.

- **NFR-007 (Shadow safety — §71.3, Appendix F)**: In shadow mode, personalised/authenticated responses MUST be bucketed by visitor class and stripped of PII before entering the repo, and mutation routes MUST never be learned by replay or auto-promoted.

- **NFR-008 (Same binary, both targets — §70.5/§68)**: The local CLI MUST be the same binary whether deploying to a self-owned Node/Cloudflare target or the hosted platform; only `0 link` and the deploy provider differ, both as lines in `ever.yml`.

- **NFR-009 (Secrets by reference — Constitution §9)**: `0 env` and `0 connect` MUST reference secrets by name and resolve them through a secrets provider; secrets MUST NOT be stored in `ever.yml`.

- **NFR-010 (TypeScript-first MVP — Constitution §12, Appendix L)**: The MVP command surface is a single TypeScript runtime; the framework CLI is built on the conventional Node CLI framework idiom (verbs/flags/runtime plugins) with the agentic console as a terminal UI. The spec fixes the WHAT of the surface; the HOW (specific libraries) is deferred to the plan.

### Key Entities

- **The `0` binary** — the single command-line entry point with two registers (verb-typed framework CLI; bare agentic console), sharing one `ever.yml`, data repo, and Agent.
- **Verb** — a one-shot, scriptable invocation of `0` that does exactly one thing and exits with a status code; the unit of the framework/operator surface.
- **Teaching verb** — a verb that states an intent (a fact, correction, retraction, preference, rule, prohibition, tone, learned source, connected source, or goal) which the model interprets to change the repo; the unit is intent, never CRUD. **Editing content IS teaching** — there is no `0 content update` field-write verb.
- **Ops-verb set** — the deployment-lifecycle verbs `env`, `link`, `pull`, `promote`, `rollback`, `logs`, `inspect`, `domains`, `alias` (plus `dev`/`build`/`deploy`); `promote`/`rollback` re-point an alias at an immutable render (no rebuild). The detailed contract is owned by [034-cli-ops-verbs](../034-cli-ops-verbs/spec.md); this spec carries them in the canonical command tree.
- **Memory verb (`0 memory <edit>`)** — the named-memory escape hatch that edits durable guidance (`.ever/instructions.md`) directly (the `CLAUDE.md`/`AGENTS.md` analogue). The **only** sanctioned direct, non-model edit path, scoped to guidance, never content. Does not append a model-interpreted journal entry. See [027-agentic-primitives](../027-agentic-primitives/spec.md).
- **Init verb (`0 init`)** — scaffolds `.ever/instructions.md` + the teaching journal in place (the durable-guidance / memory bootstrap); the teaching-verb facet of in-place init (same verb as FR-005's operator-side init).
- **Validate / import verbs** — `0 validate` is a read-only check of the repo against its schemas (flags stale/contradictory facts, mutates nothing); `0 import <source>` ingests external sources. These are the two non-teaching data on-ramps that survive the removal of `0 content update`. **Shipped (v2):** realized as a top-level `0 validate` (read-only, non-zero exit on problems so it gates CI) plus a **scoped `0 content <import|validate>` topic** for bulk DATA ingest (`0 content import <source>`) and a repeat read-only check — the `0 content` name is retained but exposes **only** `import`/`validate`, never `update` (FR-009d).
- **Sub-agents verb (`0 agents`)** — `0 agents <list|create>` manages specialist sub-agents under `.ever/agents/`; `list` is a deterministic CI-safe one-shot, `create` writes an agent file with a scoped tool set as a reviewable data diff. The `0` facet of the §38.2 sub-agent primitive (deep behavior in 006/034/027) (FR-009e).
- **Migrate verb (`0 migrate`)** — `0 migrate [<section>]` runs detect → import → map → verify → cut over a Next/Astro/CMS site, writing only confirmed FACTS (skill + tool decl, markup-free schema, name-only env refs) with the `appCodeLines: 0` invariant; the bare-`0` "detected-app" branch offers it alongside `0 init`. Orchestrator owned by feature 015 (FR-009f).
- **Profile overlay (`--profile`)** — a declarative overlay name accepted by **any** verb (read from raw argv by the command base), applied on top of `ever.yml` at context-build time with secrets kept by name; the `0` surface of the §034 `--profile` primitive (FR-031).
- **Teaching journal** — the ordered, append-only record of every model-interpreted teaching intent under `.ever/journal/`, kept as reviewable repo data so the site's learned behaviour is portable and replayable. `0 init` creates it; `0 validate` and `0 memory <edit>` do not append model-interpreted entries.
- **Instructions / guidance** — durable behavioural guidance (preferences, rules, prohibitions, tone) stored under `.ever/` (e.g. `.ever/instructions.md`), distinct from content facts.
- **Loop** — autonomous work toward a goal, bounded by an eval bar and a budget so it cannot run away.
- **Workflow** — a defined, deterministic, multi-step routine stored under `.ever/workflows/`.
- **Schedule** — a teaching/refresh command registered to run on a cadence.
- **Shadow** — a transparent reverse-proxy relationship in front of a live origin that serves the real site unchanged while privately learning an Ever Zero copy from observed traffic, route-by-route promotable.
- **Extension-contributed verb** — a `0 <topic>:<cmd>` command added by an installed plugin at runtime, appearing in the command tree without a core rebuild and removable cleanly.
- **Register choice** — the rule for which surface to use: name the exact change → use a verb; name only the intent → open the console.

## Out of Scope

- The internal behaviour, streaming tool loop, permission modes, transcript, status footer, durable sessions, and slash-command set of the agentic console itself (that is the console's own feature; this spec covers only that bare `0` opens it and how registers relate).
- The mechanics of how the model decides where a fact belongs or constructs a diff (model/agent behaviour, covered by the Agent and data-repo specs).
- Scaffolding the new-repo flow (`create-ever-zero` / `npx create-ever-zero`), which ships as a separate package — this spec covers only that bare `0` branches to it in an empty directory.
- The render pipeline, tiers, caching, and prebake internals that verbs like `build`, `dev`, `deploy`, and `watch` drive.
- The hosted platform (dashboard internals, workspace registry, billing) beyond the `0 ui`, `0 login`, and `0 link` verbs being present.
- Source migration and CMS import on-ramps (separate adoption features); this spec covers in-place init and shadow mode only as they are reached through `0`/`0 init`/`0 shadow`.
- The self-improvement review pass and golden-eval internals behind `0 review` / `0 eval`.
- The **detailed ops-verb semantics** (conventional verb names, the three-environment model, the `link`/`pull` split, provenance-rich `logs`/`inspect`, the no-rebuild promote/rollback against `ever.output/`, `--prebuilt`/`--target` deploy flags) and the **post-2024 console primitives** (`/plan` mode, `.ever/agents/` sub-agents, console hooks, `--profile`, `/mcp__<server>__<prompt>`, `/rewind`) — these are the v2 delta owned by [034-cli-ops-verbs](../034-cli-ops-verbs/spec.md). This spec carries the verbs in the canonical command tree and the teaching-side removals/additions; 034 owns their behavior.
- The Skills / Memory / Tools primitive formats that `0 memory` and `0 init` write into and `0 connect`/`0 learn` produce — [027-agentic-primitives](../027-agentic-primitives/spec.md). The journal/replay loop internals — [013-self-improvement](../013-self-improvement/spec.md).
- Concrete implementation libraries, command-routing internals, flag parsing, and plugin-loading mechanics (deferred to the plan).

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to a design-doc anchor (§70.1 command tables, §38.1/§38.2, §24.6/§24.7, §70.4/§70.5).
- [ ] No requirement specifies implementation libraries, command-routing internals, or flag-parsing mechanics (HOW deferred to the plan).
- [ ] The two-register model (verb vs bare console) is stated and the register-choice rule is testable.
- [ ] Every teaching verb is enumerated with where its result lands (content vs `.ever/` guidance), including the v2 additions `init` / `memory` / `validate`.
- [ ] The teaching-verb-as-intent property (coach, the model edits, reviewable diff) is captured as a requirement, not assumed.
- [ ] **No `0 content update` verb exists** — editing content is routed through teaching (`fact`/`correct`/`forget`/`learn`); only `0 memory <edit>` (guidance) and `0 import`/`0 validate` (non-teaching data ops) remain (§24.4, §38.1).
- [ ] The full Vercel-parity ops set (`env`/`link`/`pull`/`promote`/`rollback`/`logs`/`inspect`/`domains`/`alias`) is present in the command tree and cross-referenced to [034-cli-ops-verbs](../034-cli-ops-verbs/spec.md) for its detailed semantics (no re-specification).
- [ ] The journal/replay relationship (append-on-teach, replay re-runs in order) is specified — and the non-appenders (`validate` read-only, `memory <edit>` direct, `init` creates) are called out.
- [ ] `0 why` (and `0 validate`) are required to be read-only by construction.
- [ ] `0 loop` is required to be bounded by an eval bar and a budget/tool-call/file-touch ceiling.
- [ ] Shadow-mode safety (PII stripping, no mutation-route auto-promotion) is captured.
- [ ] Runtime extensibility (plugin-contributed verbs appear without a core rebuild; `0 remove` reverses) is captured.
- [ ] Constitution constraints (facts-not-code, reviewable/reversible commits, bounded autonomy, runtime plugins, secrets by reference, TS-first MVP) are reflected in the NFRs.
- [ ] Acceptance scenarios are written as testable Given/When/Then.
- [ ] All open questions are recorded under Clarifications.

## Clarifications

- [PARTIALLY RESOLVED in code: a non-scaffold verb run outside an Ever Zero repo returns `{ error: "not-an-ever-repo", hint: "run \`0 init\` first" }` with **exit code 2** (consistent across the shipped command bodies). The required shape — a clear outcome + non-zero exit, never a silent failure — is met. Remaining governance task: ratify exit code 2 as the canonical value.]
- [NEEDS CLARIFICATION: Collision/precedence rule between a core verb name and a plugin-contributed `0 <topic>:<cmd>` verb is not specified.]
- [RESOLVED in code (FR-033): `0 replay` ships with `--since <tag>` plus `--model <name>`, `--kit <name>`, and `--fork <repo>` selectors (the replay target triple); an omitted selector defaults to current config. The `--since` tag vocabulary (journal tag vs Git tag vs date) remains an open governance note carried on the journal-schema `tag` field.]
- [NEEDS CLARIFICATION: The task brief lists a `sources` verb, but the design doc exposes `/sources` only as an in-console slash command (§39.1, §70.5) with no standalone `0 sources` verb; binding a data source is `0 connect <dsn>`. Confirm whether a top-level `0 sources` verb is intended.]
- [NEEDS CLARIFICATION: `0 schedule` cadence vocabulary (e.g. `daily`, cron expressions, named cadences) is shown only by example (`daily`); the accepted cadence grammar is not enumerated.]
- [RESOLVED in code: `0 shadow promote` accepts **variadic** route arguments with globs allowed (`0 shadow promote /products /product/*`); the command is non-strict and filters mutation routes out of the cut-over (reported under `excludedMutations`, never promoted). Modeled as `routes: string[]`.]
- [RESOLVED in v2 — recorded for traceability: the §70.1 command table still lists a `0 content <update/import/validate>` row calling it "the literal escape hatch," but §24.4 and §38.1 Table 30 (v2) are authoritative and state "there is no separate `0 content update` verb" because editing content IS teaching. This spec follows §24.4/§38.1: no `0 content update`; `0 import` and `0 validate` are the surviving non-teaching data verbs and `0 memory <edit>` is the guidance-only escape hatch. The stale §70.1 row is a doc inconsistency to be reconciled in the design text, not a spec ambiguity.]
- [RESOLVED in code (FR-009d): the shipped CLI keeps **both** forms — a SCOPED `0 content <import|validate>` topic (retaining the `0 content` name but exposing only `import`/`validate`, never `update`) AND a TOP-LEVEL `0 validate` verb. There is **no** standalone top-level `0 import` (bulk ingest is `0 content import <source>`). The firm invariant — no `0 content update` field-write — is preserved. Original note retained for traceability: the §38 / §38.1 tables present `import`/`validate` as top-level; the stale §70.1 row implied a `0 content` topic; the code reconciled by keeping the topic for ingest and surfacing `validate` top-level.]
- [NEEDS CLARIFICATION: `0 memory` sub-action grammar — Table 30 shows `0 memory <edit>`; whether `memory` takes other sub-actions (e.g. `show`, `path`) or only `edit` is not enumerated (cross-ref [027-agentic-primitives](../027-agentic-primitives/spec.md)).]
- [RESOLVED in code (FR-009c): there is a SINGLE `0 init` verb with both facets — it adds `.ever/` + a minimal `ever.yml` (operator) AND scaffolds `.ever/instructions.md` + the teaching journal in place (teaching). It is idempotent (an already-initialized repo reports "already an Ever Zero repo"). See also [011-scaffolder-init](../011-scaffolder-init/spec.md) and [034-cli-ops-verbs](../034-cli-ops-verbs/spec.md).]
- [NEEDS CLARIFICATION: the detailed Vercel-parity ops semantics (env action set `<ls|add|update|rm|pull|run>`, `link`/`pull` split, `--prebuilt`/`--target`, no-rebuild promote/rollback, provenance-rich logs/inspect) are owned by [034-cli-ops-verbs](../034-cli-ops-verbs/spec.md), which carries its own open questions (retention window for immutable renders, `pull` vs `env pull` overlap, custom environments). This spec defers to 034 for their resolution.]

- [SHIPPED-STATE NOTE (oclif topic separator): the shipped `apps/cli/package.json` sets oclif `topicSeparator` to a **space** (not the colon the design text uses for `0 <topic>:<cmd>`). Live invocations are therefore space-separated — `0 shadow promote`, `0 analytics report` — while the typed command catalog keys topic/contributed verbs as `topic:cmd` for lookup. The two are equivalent; this is a cosmetic separator choice, not a surface change. Confirm the canonical written form (`:` vs space) for docs.]

- [SHIPPED-STATE NOTE (additive verbs not in the original §70.1 tables): the shipped surface adds `0 agents <list|create>` (FR-009e, the one-shot facet of the §38.2 sub-agent primitive) and `0 migrate [<section>]` (FR-009f, the feature-015 source-migration verb). Both are additive to the canonical tree; their deep behavior is owned by sibling specs (006/034/027 for sub-agents, 015 for migration).]

- [SHIPPED-STATE NOTE (package identity): the binary package (`apps/cli/package.json`) ships as name `"0"` with `bin: { "0": "./dist/bin/run.js" }` (built output), not the `@ever-zero/cli` / `./bin/run.js` naming the plan's structure sketch used. The bin name `0` and the two-register behavior are unchanged; only the package name and the built bin path differ from the plan sketch.]

- [SHIPPED-STATE NOTE (`0 why` / `0 validate` read-only enforcement): the contract `cli-command.ts` models read-only verbs with a static `Omit<CommandContext, "git" | "secrets">` context. The shipped `why`/`validate` instead extend the ordinary `EverCommand` and enforce read-only **by construction at the body level** (they open no write path: `why` never resolves the write sockets; `validate` returns `mutated: false` and sets `requiresBoot = false`). The invariant (zero repo writes, no journal append) holds; only the enforcement mechanism (body-level vs type-level Omit) differs from the contract's stricter ideal.]
