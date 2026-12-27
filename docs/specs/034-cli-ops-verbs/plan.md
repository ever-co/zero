# Implementation Plan: CLI ops verbs + console primitives

**Spec**: ./spec.md · **Repo**: ever

> Scope: the **v2 delta** on the `0` binary in `apps/cli` — the deployment-lifecycle
> ops verbs (`env`, `link`, `pull`, `promote`, `rollback`, `logs`, `inspect`, `domains`, `alias`,
> plus `deploy --prebuilt/--target`) and the post-2024 agentic-console primitives (`/plan` as a 5th
> permission mode, specialist sub-agents under `.ever/agents/`, console hooks over the kernel bus,
> named `--profile` overlays, `/mcp__<server>__<prompt>`, `/rewind`, and the teaching verbs
> `0 init` / `0 memory` / `0 validate`). The base verbs (`005-cli-verbs`), the base console
> (`006-cli-console`), the deploy-target provider impls (`010-deploy-targets`), the policy gate
> (`016-policy-gate`), the kernel bus (`001-plugin-kernel`), and the self-improvement loop
> (`013-self-improvement`) are out of scope — integration points, not re-specified. Everything
> traces to the design doc (§38 / §38.1 / §38.2 / §39 / §39.1 / §62 / §70.1–§70.5); nothing is invented.

## Technical Context

| Concern | Choice | WHY (design doc / Appendix L ) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L Listing 15 / §43: one ecosystem for Agent + web + CLI. Constitution Principle 12 — single complete TS runtime; Python/Rust deferred, MUST NOT fork the verb/console contract. |
| CLI framework (verbs) | **oclif** (topic routing, dynamic command loading, runtime `plugins:install`) | §38 / §70.4: "built on oclif, the one mainstream Node CLI framework with a real third-party plugin system" — lets a plugin register `0 <topic>:<cmd>` with no core change. Appendix B impl-stack ref 2 (oclif). The ops verbs are oclif commands; the console primitives ride the same binary. |
| Console TUI | **Ink 7** (React for the terminal) over the **AI SDK 6 `ToolLoopAgent`** | §39: "an Ink TUI over the AI SDK tool loop with a permission model." Appendix B impl-stack refs 1 (Ink), 3 (AI SDK 6). The five-mode permission model, slash commands, sub-agents, hooks, `/rewind` all live in this loop. |
| Permission model | **Five modes: `plan` · `read-only` · `accept-edits` · `prompt` · `bypass`** | §39 / §70.2 "Plan mode" row + the design: add `plan` (propose-only) as the fifth. `read-only` runs in parallel; edits + rebuilds run sequentially; rules persist per repo (§39). Alternative beaten: plan as a transient state over four modes — flagged `[NEEDS CLARIFICATION]`. |
| Ops-verb semantics | **Conventional verb names; act on the immutable render** | §62 Table 33 + the design: the immutable artifact is the **rendered** `ever.output/` (Build-Output-API analog), not source. `promote`/`rollback` = instant alias re-point, **no rebuild**; `deploy --prebuilt` deploys an existing render. Constitution Principle 1 (data repo code-free), Principle 3 (render is the pinned immutable artifact). |
| Deploy delegation | **Behind the `DeployTarget` provider** (`packages/plugins/deploy-*`) | §37 / §48 Table 23: deploy target is a provider, resolved one-per-environment by the kernel. `0 promote/rollback/logs/inspect/domains/alias` delegate to the resolved target; `apps/cli` carries **no** vendor edge (Constitution Principle 8). |
| Environments | **Three: production / preview / development** | §62: production (live alias), preview (per-branch / per-PR immutable deployment), development (`0 dev`). Env vars + the resolved Agent/model scope per environment. Custom envs via `--target` flagged `[NEEDS CLARIFICATION]`. |
| Console hooks | **Over the existing UnJS `hookable` kernel bus** (§31), not a new event system | §70.2 "Hooks / lifecycle" row + the design: events `SessionStart`, `UserPromptSubmit`, `PreToolUse`/`PostToolUse`, `Stop`, `PreCompact`; `PreToolUse` returns `allow\|deny\|ask\|defer` and may modify input, routed through the policy gate (§58). NFR-005 — reuse one extension mechanism. |
| Sub-agents | **Definitions under `.ever/agents/`** (own context window + scoped tool set) | §38.2 Table 31 / §70.2 "Sub-agents": managed by `/agents` / `0 agents`; dispatched as background workers by `0 loop`/`0 workflow`. Tool scope gated by the permission model (§70.4). Separate-context vs scoped-prompt is `[NEEDS CLARIFICATION]`. |
| Config & profiles | **`ever.yml` (declarative YAML) + named `--profile` overlays; project `.ever/` + user `~/.ever/` scope** | §70.1 `0 config --profile` + §70.2 "Config & profiles" + the design: the Codex `config.toml` profiles analogue. Never `ever.config.ts` (Constitution Principle 1; Appendix L "rejected: executable"). Secrets by name via a secrets provider (§33). |
| MCP prompts | **`/mcp__<server>__<prompt>` surfaced dynamically from connected MCP servers** | §39.1 / §64 / §70.2 "MCP": Ever Zero is on both sides of MCP — the console consumes server prompts as slashes; `@ever-zero/proto-mcp` (§64) exposes Ever Zero flows as `/mcp__ever__<prompt>` inside other hosts. Appendix B impl-stack ref 18 (MCP TS SDK). |
| Memory / teaching | **`.ever/instructions.md` + the ordered teaching journal (`.ever/journal/`)** | §38.1: Ever Zero's `CLAUDE.md`/`AGENTS.md` equivalent, but **ordered and replayable** (`0 replay`). `0 init` scaffolds in place, `0 memory <edit>` edits guidance directly, `0 validate` read-only schema/consistency check. NFR-007. |
| Provenance in logs | **`0 logs`/`0 inspect` carry model / version / seed / cache-hit** | §62 Table 33 + §15.2: strictly richer than `vercel logs` — output carries generation provenance (Constitution Principle 5). |
| Testing | **Vitest (unit/contract) + an oclif command test harness; e2e via `apps/e2e`** | §43 / Listing 15 names `e2e` (end-to-end tests). Vitest is the Vite-native runner consistent with the substrate (Appendix L). [NEEDS CLARIFICATION: the doc names no specific unit-test runner; Vitest chosen for substrate consistency.] |
| Out-of-scope (honesty gate) | **No hosted-platform/billing verbs** | §62 "Out of scope" + the design: `buy`, `blob`, `certs`, `dns`, `firewall`, `cache purge`, `metrics`/`traces`/`usage`, `rolling-release`, `microfrontends`, `webhooks`, `teams`/`project`. These belong to the managed `ever.co` host (§37). |

**Key dependencies (direct, with WHY):**

- `@oclif/core` — the verb tree the ops verbs register into; supplies the runtime plugin system so a plugin can add `0 <topic>:<cmd>` without a core change (§38, §70.4).
- `ink` + `react` — the console TUI the new permission mode / sub-agent / hook / rewind UI render into (§39).
- `ai` (Vercel AI SDK 6, `ToolLoopAgent`) — the console agent loop the primitives hook into; `prepareStep`/permission gating selects tools per step (§40, §16b).
- `hookable` (UnJS) — **reused** from `@ever-zero/kernel` (§31): the console hook surface is a contribution to the existing bus, not a new dependency (NFR-005).
- `@modelcontextprotocol/sdk` — to discover connected MCP servers' prompts and surface them as `/mcp__<server>__<prompt>` (§64; Appendix B ref 18).
- `@ever-zero/kernel` + `@ever-zero/plugin` (workspace) — the kernel resolves the `DeployTarget` provider the ops verbs delegate to, and the permission/manifest machinery the console primitives are gated by; imported as **types/runtime**, no vendor edge.
- The **resolved `DeployTarget` provider** (`packages/plugins/deploy-*`) — promote/rollback/logs/inspect/domains/alias call through it; `apps/cli` depends on the *interface*, not a concrete target.

`apps/cli` deliberately does **not** depend on: any Git host SDK, any model vendor SDK, any concrete deploy target, or any hosted-platform billing API. Those are resolved providers or live in `packages/plugins/*` / the managed host.

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | Promote/rollback act on the immutable **rendered** `ever.output/`, never source; the data repo stays code-free. Profiles + per-env selection are declarative `ever.yml` overlays, never `ever.config.ts`. Teaching verbs write facts/guidance, not code (FR-004, FR-007, NFR-006). |
| 2 | Agent is the request handler | **PASS (boundary)** | The console primitives keep the model as the handler that interprets intent and edits the repo (`teach, the model edits`); `0 memory <edit>` is the explicit escape hatch. The ops verbs are operational, off the render path — they ship an artifact the Agent already produced (NFR-008). |
| 3 | Probabilistic planning, deterministic output | **PASS** | Ops verbs are deterministic, scriptable, exit-coded, machine-readable (no prompt on the one-shot path). Promote/rollback re-point at a **pinned** immutable render — `(intent, data-version, seed)` reproducible (FR-013, NFR-002). `/plan` mode produces a deterministic diff + preview. |
| 4 | Cache-first | **NA** | A runtime concern. `0 logs`/`0 inspect` *report* tier/cache-hit (provenance) but introduce no per-request inference; promote/rollback never rebuild, so the warm caches behind a render are preserved. |
| 5 | No hallucinated facts — grounded | **PASS** | `0 logs`/`0 inspect` carry provenance (model/version/seed/cache-hit, §15.2); `0 validate` flags stale/contradictory facts read-only. Output carries provenance, never an ungrounded claim (FR-009, FR-026, NFR-003). |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | Previews are opened as links, **never iframes** (§9.4, FR-012). `PreToolUse` hooks route through the policy-before-execution gate (§58); a primitive widens what the console can do, never what it may bypass (FR-020, NFR-004). |
| 7 | One source, every audience | **NA** | A projection concern. `0 logs` returns machine-readable output and the console tools return Markdown/JSON so a host agent can drive Ever Zero, but the bi-modal projection itself is owned downstream. |
| 8 | Everything swappable except the fixed substrate | **PASS** | Deploy-lifecycle verbs delegate to the resolved `DeployTarget` provider; the per-env Agent/model is a swappable `AgentProvider` selection; console hooks reuse the one kernel bus. No vendor baked into `apps/cli` (CON-001, FR-007, NFR-005). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | All three plugin contribution surfaces (verbs, console tools, slash commands) load at runtime via the `@ever-zero/plugin-NAME` manifest; `0 add` wires with a reviewable `ever.yml` diff, no core rebuild. Sub-agent tool sets and profiles are least-privilege, secrets by name (FR-018, FR-021, FR-029, NFR-006). |
| 10 | Self-improvement = reviewable, reversible commits | **PASS** | Previews are how a self-improvement PR is reviewed before `0 promote`; rollback is a one-command instant revert; teaching lands as ordered, replayable journal entries; profiles/selection land as reviewable `ever.yml` diffs (FR-012, FR-003, NFR-007). |
| 11 | Stable, crawlable URLs | **NA (supportive)** | `0 domains`/`0 alias` manage stable custom + preview URLs; promote/rollback re-point aliases without breaking the URL space — supportive of, never in tension with, the principle. |
| 12 | TypeScript first; one spec across languages | **PASS** | One `0` binary (oclif verbs + Ink console) in `apps/cli`, TypeScript end-to-end; the verb/console contract is authoritative and MUST NOT be forked by later runtimes (NFR-009). |

**Violations / gates:** none. No principle is violated. The open items are clarifications drawn from the design (retention/rollback depth, `pull` vs `env pull`, custom envs, `redeploy`/`list`, plan-as-mode-vs-state, sub-agent context model, hook-event subset, custom-commands-vs-Skills, `/rewind` vs `0 rollback`) — not constitutional conflicts — see Complexity & Risks.

## Project Structure

Real paths this feature touches/creates in the `ever` monorepo (per §43 / Listing 15 — `apps/cli` is the `0` binary, oclif verbs + the Ink console). It **extends** `005-cli-verbs` / `006-cli-console`; it does not create a new app.

```
apps/
  cli/                              # the 0 binary (oclif verbs) + the Ink agentic console
    src/
      commands/                     # oclif command tree (verbs)
        ops/                        # NEW v2 ops verbs (this feature)
          env.ts                    # 0 env <ls|add|update|rm|pull|run>  (vercel env)
          link.ts                   # 0 link            (vercel link)
          pull.ts                   # 0 pull            (vercel pull — settings+env)
          promote.ts                # 0 promote <id> / 0 promote status  (instant re-point)
          rollback.ts               # 0 rollback [id] / 0 rollback status
          logs.ts                   # 0 logs [--follow] (provenance-rich)
          inspect.ts                # 0 inspect <id> [--logs]
          domains.ts                # 0 domains <ls|add|rm>
          alias.ts                  # 0 alias <deployment> <domain>
        deploy.ts                   # EXTENDED: --prebuilt / --target flags (base verb in 005)
        teach/                      # NEW teaching/memory verbs (this feature's delta)
          init.ts                   # 0 init  (in-place scaffold of .ever/instructions.md + journal)
          memory.ts                 # 0 memory <edit>
          validate.ts               # 0 validate  (read-only schema/consistency check)
        agents.ts                   # 0 agents <list|create>  (specialist sub-agents)
        config.ts                   # EXTENDED: --profile <name> overlay
      ops/
        deploy-ops.ts               # thin layer over the resolved DeployTarget provider
        environments.ts             # the three-environment model (prod/preview/dev) + scoping
        artifact.ts                 # immutable-render (ever.output/) reference + retention guard
      console/                      # the Ink agentic console (base in 006; this adds primitives)
        permission/
          modes.ts                  # NEW: the five-mode model incl. `plan` (propose-only)
          plan-mode.ts              # NEW: propose-only — batched data diff + preview, apply nothing
        agents/
          registry.ts               # NEW: load .ever/agents/ defs; own context window + scoped tools
          dispatch.ts               # NEW: background-worker dispatch from loop/workflow
        hooks/
          events.ts                 # NEW: the lifecycle event set (SessionStart, PreToolUse, …)
          bus-bridge.ts             # NEW: bridge console hooks onto the @ever-zero/kernel hookable bus
          decision.ts               # NEW: PreToolUse allow|deny|ask|defer → policy gate (§58)
        commands/
          slash.ts                  # EXTENDED: the v2 grouped slash set (/plan, /agents, …)
          mcp-prompts.ts            # NEW: discover MCP servers → /mcp__<server>__<prompt>
        session/
          rewind.ts                 # NEW: checkpoint/rewind (data repo + conversation together)
        profiles/
          resolve.ts                # NEW: --profile overlay; project .ever/ + user ~/.ever/ scope
    test/                           # oclif command tests + Vitest unit/contract tests
      ops/*.test.ts
      console/*.test.ts

apps/
  e2e/                              # end-to-end tests (Listing 15) — CI ops-verb + console e2e

docs/specs/034-cli-ops-verbs/
  spec.md  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    ops-verbs.ts                    # the OpsVerb / DeployTarget-facing TS surface (promote/rollback/…)
    console-primitives.ts           # PermissionMode, SubAgentDef, ConsoleHook, Profile, McpPromptCmd
    hook-events.schema.json         # the console hook event payloads, as JSON Schema
    agent-def.schema.json           # the .ever/agents/<name>.md front-matter manifest, as JSON Schema
```

Notes:
- The ops verbs **delegate** to the resolved `DeployTarget` provider — `apps/cli` owns the verb shape and the immutable-render contract, the provider owns the host-specific re-point/stream/domain calls (Constitution Principle 8; CON-001).
- The console hook surface is a **contribution to the `@ever-zero/kernel` bus** (§31), not a parallel event system — `bus-bridge.ts` registers the console events onto the existing `hookable` instance (NFR-005).
- Sub-agent tool sets and `--profile` overlays are gated by the **one** permission model the console already enforces (§70.4); this feature does not introduce a second gate.

**As-built layout reconciliation (additive — the sketch above is conceptual; this is what shipped).**
The verbs landed **flat** under `apps/cli/src/commands/*.ts` (e.g. `commands/{deploy,env,link,pull,promote,rollback,logs,inspect,domains,alias,agents,init,memory,validate,config}.ts`) rather than the nested `commands/ops/` / `commands/teach/` topics the sketch drew — an equivalent, valid oclif layout. The ops support layer is `apps/cli/src/ops/{deploy-ops,environments,artifact,plan,contracts}.ts` and the console primitives are `apps/cli/src/console/{permission/{modes,plan-mode},agents/{registry,dispatch},hooks/{events,bus-bridge,decision},profiles/resolve,session/rewind,commands/mcp-prompts}.ts`, with the authoritative contracts vendored to `src/ops/contracts.ts` + `src/console/contracts-v2.ts` and the JSON Schemas bundled at `src/console/agents/agent-def.schema.json` + `src/console/hooks/hook-events.schema.json`. The teaching/memory backing is `src/memory-ops.ts` (`RepoMemoryOps`). An additive deterministic op-plan module — `src/ops/plan.ts` (`buildOpPlan`/`planRoutes`/`planTarget`/`planRenders`) — was added to realize the creds-free planning half (FR-030, NFR-010); the kernel resolution + plan glue is `src/kernel-bridge.ts` (`resolveDeployOps`). No file from the sketch was dropped; the names map 1:1, only the topic nesting differs.
- Additive hardening seams shipped on top of the contracts (documented in spec FR-030…FR-034 / NFR-010…NFR-011, research D11, data-model "Additive shipped seams"): the deterministic op plan, the slash-registry guardrails (`registerStrict`/`BuiltinOverrideError`/`unregister`/`help`), the widen-only configurable `PermissionGateOptions`/`DEFAULT_CODE_EXTENSIONS` (with `CODE_EXTENSIONS` kept as a `@deprecated` alias), the most-restrictive `PreToolUse` decision aggregation (`resolvePreToolUse`), and the profile secret-leak guard (`assertSecretsByName`).

**As-built reconciliation — three seams that are NOW REAL (additive; the prior "TODO(M2)" notes resolved).**
The alignment pass confirms three capabilities the earlier drafts described as deferred/stubbed have SHIPPED in `apps/cli`; they are documented additively in spec FR-035…FR-037, research D12, data-model "Additive shipped seams", and Phase G of tasks. Nothing is removed; the residual live halves that remain `TODO(M2)` are named honestly.
1. **Catalog-driven `0 add` (FR-035).** `commands/add.ts` now dispatches by KIND via `@ever-zero/catalog`: a catalogued SKILL (`isCatalogSkill`) is **really installed** into `.ever/skills/<name>/SKILL.md` through `installSkill` (REAL: catalog row resolution, level-1 `validateSkillManifest`, deterministic byte-stable front-matter, idempotent write-through via an injected `SkillFileSink` — `apps/cli` supplies the Node-FS sink, the catalog package keeps no `node:fs` edge); otherwise the name resolves **catalog-first** through `package-name.ts` `resolvePluginPackage` (`@ever-zero/catalog` `resolveCatalogPackage` → real `@ever-zero/*` package, else the `ever-plugin-<name>` community fallback) and is wired into `ever.yml` `plugins:` as a reviewable data diff. The residual live halves still marked `TODO(M2)`: the node_modules package install (`add.ts`) and the skill-registry fetch of disclosure levels 2/3 (surfaced as `installSkill`'s `bodyPending: true`). This realizes the 027-agentic-primitives §72.8 residual ("`0 add <skill>` does not pull a skill into `.ever/skills/`") inside `apps/cli`.
2. **ToolHost EXECUTES the guarded tool (FR-036).** `console/tool-host.ts` `ToolHost.guard()` no longer merely gates — after the PreToolUse hooks + the one permission gate clear, it **runs `tool.invoke`** with the (possibly hook-modified) effective input, then asserts the produced `RepoEdit` is not-code and RE-gates it against the actually-produced edit (`previewEdit` lets the gate see the REAL target before any side effect; `ToolHostOptions.enforceCapabilities` is an opt-in least-privilege check; `ToolHostOptions.gate` threads `PermissionGateOptions`). `console/turn-loop.ts` `gatedToolSet`/`runTurn` projects mounted `ConsoleTool`s into the AI-SDK `ToolSet` with each `execute` routed through `host.guard`, bounded by the §9.1 trajectory budget; a gate stop surfaces as a tool error the loop feeds back — never a silent bypass. This is the realized §16b.3 gated tool loop; the mid-stream `call → execute → feed` mechanics remain the adapter's (007-provider-ai-sdk).
3. **`launchConsole.submit` drives a real gated turn (FR-036).** `console/launch.ts` returns a `ConsoleHandle` whose `submit(input)` drives ONE streaming turn through the resolved agent via `runTurn`, handing it the gated `ToolHost`; with NO agent it DEGRADES GRACEFULLY by default (a non-crashing `TurnResult { degraded: true }` carrying `NO_AGENT_NOTICE`; `throwWhenNoAgent` opts back into the historical throw — Principle 8). The remaining `TODO(M2)` is the Ink INPUT LINE (keyboard read → slash vs free-text), the `prompt`-mode confirm dialog, and the PTY→socket browser relay; the programmatic gated turn driver the keyboard loop wraps is real.

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded in §38–§39, §62, §70.1–§70.5):

1. **Ops-verb parity & the immutable-render semantics** — conventional verb names; promote/rollback as instant alias re-points against `ever.output/`, never a rebuild; `deploy --prebuilt/--target`. (Decision: conventional names, semantics adapted to the render artifact — §62)
2. **`promote`/`rollback`/`logs`/`domains` delegation** — how each verb calls the resolved `DeployTarget` provider while keeping `apps/cli` vendor-free, and what `status` subcommands report.
3. **The fifth permission mode (`plan`)** — `plan` as a propose-only mode (diff + preview, apply nothing) vs. a transient state over the four. (Decision proposed: fifth mode; the doc lists five — §39 / §70.2; open-q flagged.)
4. **Sub-agent context model & tool scoping** — separate context window vs scoped prompt over the same data repo; how `.ever/agents/` defs declare a scoped tool set under the permission model. 
5. **Console hooks over the kernel bus** — which of the 12 events ship first (likely `PreToolUse`/`PostToolUse` + `SessionStart`), how `PreToolUse` returns `allow|deny|ask|defer` and routes through the policy gate (§58), and why this is a bus contribution, not a new system.
6. **Named profiles & config scope** — `--profile` overlay merge order over `ever.yml`; project `.ever/` vs user `~/.ever/` precedence; secrets-by-name preserved.
7. **MCP-prompt command discovery** — how connected MCP servers' prompts become `/mcp__<server>__<prompt>` slashes, and the bidirectional tie to `@ever-zero/proto-mcp` (§64).
8. **Checkpoint/rewind** — what a checkpoint captures (data-repo state + conversation), how `/rewind` restores both together, and the boundary vs `0 rollback` (production alias). (Open-q flagged.)
9. **Teaching/memory verbs** — `0 init` in-place vs `create-ever-zero` new-repo; `0 memory <edit>` vs the teach verbs; `0 validate` read-only; the journal as ordered/replayable memory.
10. **Open Vercel-parity questions** — `0 pull` vs `0 env pull`, custom environments / `--target`, `0 redeploy`/`0 list`.

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section or brief.

## Phase 1 — Design

- **`data-model.md`** — the entities of §62 / §39 / §70.1–§70.2 as TS-ish interfaces: `OpsVerb` + `Environment` + `ImmutableRender`, `DeployAlias` (promote/rollback target), `PermissionMode` (five), `PlanProposal`, `SubAgentDef`, `ConsoleHook` + `HookEvent` + `HookDecision`, `Profile`, `McpPromptCommand`, `Checkpoint`, `TeachingVerb` / `MemoryFile` / `JournalEntry` — with validation rules (re-point-never-rebuild, plan-applies-nothing, hooks-route-through-policy-gate, secrets-by-name, read-only-validate).
- **`contracts/`**:
  - `ops-verbs.ts` — the typed `OpsVerb` surface and the `DeployTarget`-facing operations (`promote`, `rollback`, `logs`, `inspect`, `domains`, `alias`, `deploy(--prebuilt/--target)`), demonstrating re-point-not-rebuild.
  - `console-primitives.ts` — `PermissionMode` (the five), `SubAgentDef`, `ConsoleHook`/`HookEvent`/`HookDecision`, `Profile`, `McpPromptCommand`, `Checkpoint` as typed contracts.
  - `hook-events.schema.json` — JSON Schema for the console hook event payloads (`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `PreCompact`) and the `allow|deny|ask|defer` decision.
  - `agent-def.schema.json` — JSON Schema for a `.ever/agents/<name>.md` front-matter manifest (name, description, scoped tools, model/effort, context).
- **`quickstart.md`** — how an operator/author exercises the feature once built: run the ops verbs in CI (build → deploy → promote → rollback, with provenance-rich logs), and in the console enter `/plan`, manage a sub-agent, wire a hook, switch a `--profile`, invoke an `/mcp__…` prompt, `/rewind`, and run `0 init`/`0 memory`/`0 validate` — proving each acts on data/an-immutable-render and keeps the page-not-patch invariant.

## Complexity & Risks

- **The immutable-render semantic is load-bearing and easy to get wrong.** Promote/rollback MUST re-point an alias at an existing `ever.output/` render and MUST NOT rebuild (FR-002/FR-003/FR-004). A naive implementation that re-renders on promote breaks the determinism guarantee (Principle 3) and the "instant, one-command revert" promise (§62). Mitigation: the contract surfaces only `repointAlias(renderId)` for promote/rollback — there is no rebuild entry point on that path; a contract test asserts no render is invoked.
- **One permission model, many new surfaces.** `/plan`, sub-agents, hooks, MCP prompts, and plugin-contributed tools each widen what the console can do; the risk is a primitive opening a bypass (Principle 6/9). Mitigation: every primitive routes through the same permission gate + `PreToolUse` policy hook (§58, §70.4); a guard test asserts a contributed tool/MCP prompt cannot perform a write the active mode/hook would block (spec edge case).
- **Console hooks vs a parallel event bus.** It would be tempting to build a second event system for the console; the design says reuse the §31 kernel `hookable` bus (NFR-005). Mitigation: `bus-bridge.ts` registers onto the existing instance; a test asserts no new bus is created.
- **Deploy-target delegation boundary.** Getting the `apps/cli` ↔ `DeployTarget` split wrong reintroduces a vendor edge into the CLI (Principle 8). Mitigation: ops verbs depend on the provider *interface* (`010-deploy-targets`), resolved by the kernel; a no-vendor-dependency audit (mirroring `001-plugin-kernel` T050) guards `apps/cli`.
- **Open clarifications (genuine brief-03/04 gaps, routed to Governance):**
  - *Rollback depth / render retention* — how far back, and the `ever.output/` retention window.
  - *`0 pull` vs `0 env pull`* — keep the split or collapse.
  - *Custom environments / `--target`* — three only, or named custom envs + `0 target`.
  - *`0 redeploy` / `0 list` parity* — needed, or covered by promote-loop/logs.
  - *`plan` mode vs transient state* — fifth permission tier or a state over four.
  - *Sub-agent context model* — separate context vs scoped prompt; per-agent tool/permission scoping.
  - *Hook-event subset for MVP* — which of the 12 events ship first.
  - *Custom commands vs Skills* — ship `.ever/commands/` raw prompts, or Skills-only.
  - *`/rewind` vs `0 rollback`* — session-only vs alias-affecting (spec edge case).
- **Provenance plumbing for `0 logs`.** Carrying model/version/seed/cache-hit (§15.2, Principle 5) means the render runtime must surface provenance the logs verb reads; this is a cross-feature seam to `003-runtime-lifecycle` / `015`-class observability — flagged so the logs verb consumes provenance rather than inventing it.

## Progress

- [x] Spec read; all FR/NFR/CON traced to design-doc sections (§38–§39, §62, §70) or the design or constitution principles
- [x] Phase 0 research complete (`research.md`) — 10 decisions recorded with rationale + alternatives (plus D11 documenting the shipped additive seams)
- [x] Constitution Check passed (no unjustified violations; Principles 1, 2, 3, 5, 6, 8, 9, 10 explicitly honored)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] Promote/rollback proven to re-point an alias against an immutable render with **no rebuild** (`ops/deploy-ops.ts` calls only `repointTo`/`promote`/`rollback`; `ops/artifact.ts` throws `RenderNotFoundError` on a pruned render — contract test `test/ops/promote-rollback.test.ts`)
- [x] The fifth permission mode (`plan`) proven to apply nothing — produces only a data diff + preview render (`console/permission/plan-mode.ts` `PlanProposal.applied: false`; `test/console/plan-mode.test.ts`)
- [x] Console hooks proven to register onto the existing `@ever-zero/kernel` bus and route `PreToolUse` through the policy gate (§58) (`console/hooks/bus-bridge.ts` over the injected `hookable`; `decision.ts` `resolvePreToolUse`; `test/console/hooks.test.ts`)
- [x] Every console primitive gated by the one permission model; a contributed tool/MCP prompt cannot bypass the active mode/hook (`test/console/one-permission-model.test.ts`)
- [x] Named `--profile` overlays + project/user config scope proven; secrets stay by-name (no inline values) (`console/profiles/resolve.ts` `assertSecretsByName`; `test/console/profiles.test.ts`)
- [x] Ops verbs proven deterministic/scriptable in CI (exit codes, machine-readable output, no prompt on the one-shot path) (`base-command.ts` `oneShot` + `--json`; `test/ops/one-shot-determinism.test.ts`)
- [x] Hosted-platform/billing verbs confirmed out of scope (parity claim honest) (`test/ops/no-hosted-verbs.test.ts`)
- [ ] Nine `[NEEDS CLARIFICATION]` items routed to Governance before implementation hardens (tracked as TODOs at their decision sites — still open)
- [x] No vendor dependency present in `apps/cli` (delegation to `DeployTarget` provider only) (`ops/deploy-ops.ts` `DeployTargetOpsRef` resolved by the kernel; `test/ops/no-vendor.test.ts`)
- [x] Additive hardening seams documented (FR-030…FR-034, NFR-010…NFR-011) and traced to shipped symbols; nothing removed
- [x] **Catalog-driven `0 add` is REAL** — `commands/add.ts` installs a catalogued SKILL into `.ever/skills/` via `@ever-zero/catalog` `installSkill` (REAL: row resolution + level-1 `validateSkillManifest` + idempotent SKILL.md write-through), else resolves the package **catalog-first** (`package-name.ts` `resolvePluginPackage` → `resolveCatalogPackage`) and wires `ever.yml` `plugins:`; residual live halves (node_modules install, skill-registry levels 2/3 `bodyPending`) honestly `TODO(M2)` (FR-035, D12; `packages/plugins/catalog/test/install.test.ts`, `apps/cli/test/package-name.test.ts`)
- [x] **ToolHost EXECUTES the guarded tool** — `console/tool-host.ts` runs `tool.invoke` after the gate clears, with `previewEdit` real-edit gating, post-execution re-gate + not-code assertion, and `ToolHostOptions` (`gate`/`enforceCapabilities`); the turn loop wires it via `gatedToolSet`/`runTurn` and `launchConsole.submit` drives a real gated turn that degrades gracefully with no agent (FR-036; `test/console/tool-host-execute.test.ts`, `tool-host-preview-gate.test.ts`, `turn-loop-gated.test.ts`, `turn-loop-no-agent.test.ts`)
- [x] Additive realized-seam pass (FR-035…FR-037, D12) traced to shipped symbols; the residual live/infra halves named, nothing removed, no code edited
