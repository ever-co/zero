# Tasks: CLI ops verbs + console primitives

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: the **v2 delta** on the `0` binary in `apps/cli` — the deployment-lifecycle ops verbs (`env`, `link`, `pull`, `promote`, `rollback`, `logs`, `inspect`, `domains`, `alias`, plus `deploy --prebuilt/--target`) and the post-2024 agentic-console primitives (`/plan` 5th mode, sub-agents under `.ever/agents/`, console hooks over the kernel bus, `--profile` overlays, `/mcp__<server>__<prompt>`, `/rewind`, and the teaching verbs `0 init` / `0 memory` / `0 validate`). The **base** verbs and console (`005-cli-verbs`, `006-cli-console`), the `DeployTarget` provider impls (`010-deploy-targets`, `packages/plugins/deploy-*`), the policy gate (`016-policy-gate`), the kernel bus (`001-plugin-kernel`), and the self-improvement loop (`013-self-improvement`) are **integration points, not re-specified** (CON-002).
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches under the real `apps/cli` tree (per plan "Project Structure"). The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **State of the tree (original M2 baseline):** `apps/cli` already exists (`005`/`006`). Flat `src/commands/{env,link,promote,rollback,logs,inspect,alias,init,…}.ts` stubs exist as M2 placeholders that `this.ok({rebuilt:false})` without delegating; `src/console/permission.ts` enforces **four** modes; there is no `commands/ops/`, `commands/teach/`, `src/ops/`, `console/permission/`, `console/agents/`, `console/hooks/`, `console/profiles/`, `console/session/`, nor `console/commands/mcp-prompts.ts` yet. This feature **adds the v2 surface** (fifth `plan` mode, the immutable-render delegation, sub-agents, hooks-over-the-bus, profiles, MCP prompts, rewind) and promotes the M2 stubs to real `DeployTarget`-delegating verbs. It MUST NOT re-spec base behavior.
>
> **STATE OF THE TREE — AS BUILT (updated; supersedes the M2 baseline above, which is kept for history).** The v2 surface has SHIPPED in `apps/cli`. The full primitive set is implemented: `src/ops/{deploy-ops,environments,artifact,plan,contracts}.ts`; `src/console/permission/{modes,plan-mode}.ts` (five-mode `FiveModeGate` reusing the base `PermissionGate`); `src/console/agents/{registry,dispatch}.ts` + `agent-def.schema.json`; `src/console/hooks/{events,bus-bridge,decision}.ts` + `hook-events.schema.json`; `src/console/profiles/resolve.ts`; `src/console/session/rewind.ts`; `src/console/commands/mcp-prompts.ts`; the contracts are vendored to `src/ops/contracts.ts` + `src/console/contracts-v2.ts`; the memory verbs are backed by `src/memory-ops.ts`. The commands landed **flat** under `src/commands/*.ts` (not nested `commands/ops/` / `commands/teach/` topics — an equivalent oclif layout). Tests exist under `test/ops/*`, `test/console/*`, `test/teach/*`, and `test/fixtures/034/*`. Tasks below that are genuinely complete are marked **[X DONE]** (kept, never removed). The plan's nested `commands/ops/`/`commands/teach/` paths are conceptual — the as-built flat paths are noted inline where they differ.
>
> **STATE OF THE TREE — ALIGNMENT-PASS UPDATE (additive).** Three capabilities earlier drafts called deferred/stubbed are confirmed SHIPPED and are now documented (Phase G, T061…T064; spec FR-035…FR-037; research D12): (1) `0 add` is a real **catalog-driven** resolver — a catalogued Skill is really installed into `.ever/skills/` via `@ever-zero/catalog` `installSkill`, else the package resolves catalog-first via `package-name.ts` and wires `ever.yml` `plugins:`; (2) `console/tool-host.ts` `ToolHost.guard()` now **executes** the guarded tool (`tool.invoke`) after the gate clears, with `previewEdit` real-edit gating + a post-execution re-gate + not-code assertion + additive `ToolHostOptions`; (3) `console/turn-loop.ts` `gatedToolSet`/`runTurn` + `console/launch.ts` `submit` drive a **real gated turn** that degrades-not-crashes with no agent. Residual `TODO(M2)` live halves named honestly: the node_modules package install, the skill-registry levels-2/3 fetch (`bodyPending`), and the interactive Ink input line + `prompt`-confirm dialog + PTY→socket browser relay. No prior task was changed or removed.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.

---

> **Status legend (added in the alignment pass):** **[X DONE]** = shipped + test-backed in `apps/cli`; tasks with no marker remain as written. Markers are additive — no task was removed or renumbered.

## Phase A — Setup (contract barrels, scaffolding, fixtures)

- **T001** **[X DONE]** Vendor the authoritative contracts into the package so source can import them without reaching into `docs/specs/` — copy `docs/specs/034-cli-ops-verbs/contracts/ops-verbs.ts` → `apps/cli/src/ops/contracts.ts` and `docs/specs/034-cli-ops-verbs/contracts/console-primitives.ts` → `apps/cli/src/console/contracts-v2.ts` (re-exporting `Environment`, `ImmutableRender`, `RenderTrace`, `InspectReport`, `DeployFlags`, `DeployTargetOps`, `EnvOps`, `ProjectBindingOps`, `OpsVerbResult`; `PermissionMode`, `PlanProposal`, `SubAgentDef`, `HookEvent`, `HookDecision`, `HookContext`, `ConsoleHook`, `Profile`, `McpPromptCommand`, `Checkpoint`, `RewindOp`, `MemoryOps`, `SlashCommandSet`). These are the load-bearing types for the whole feature (data-model "the authoritative contracts live in ./contracts/"; CON-001).

- **T002** **[X DONE]** [P] Bundle the two JSON Schemas for runtime validation — copy `docs/specs/034-cli-ops-verbs/contracts/agent-def.schema.json` → `apps/cli/src/console/agents/agent-def.schema.json` and `docs/specs/034-cli-ops-verbs/contracts/hook-events.schema.json` → `apps/cli/src/console/hooks/hook-events.schema.json`, and add an `ajv` (or the repo's existing Standard-Schema validator) devDep/dep to `apps/cli/package.json` if not already present, so discovery can validate `.ever/agents/<name>.md` front-matter and hook payloads (FR-016, FR-019, plan Phase 1 "contracts").

- **T003** **[X DONE]** [P] Create the new ops source-tree scaffolding under `apps/cli/src/ops/` — stub files (each exporting a typed signature that `throw new Error("not implemented")`) at `deploy-ops.ts` (the thin layer over the resolved `DeployTarget`), `environments.ts` (the three-environment model + scoping), and `artifact.ts` (the immutable-render `ever.output/` reference + retention guard), so Phase B tests compile and fail (plan "Project Structure → apps/cli/src/ops/").

- **T004** **[X DONE]** [P] Create the new console-primitive source-tree scaffolding (typed `not implemented` stubs) at `apps/cli/src/console/permission/{modes,plan-mode}.ts`, `apps/cli/src/console/agents/{registry,dispatch}.ts`, `apps/cli/src/console/hooks/{events,bus-bridge,decision}.ts`, `apps/cli/src/console/commands/mcp-prompts.ts`, `apps/cli/src/console/session/rewind.ts`, and `apps/cli/src/console/profiles/resolve.ts`, so Phase B specs import-resolve and fail red (plan "Project Structure → apps/cli/src/console/").

- **T005** **[X DONE]** [P] Add the shared ops/console test fixtures under `apps/cli/test/fixtures/034/` — an `ever.output/` immutable-render fixture (`{id, env, commit, output:'ever.output/', pinnedBy:{intent,dataVersion,seed}}`) plus a *pruned/missing* render id (edge case "promote/rollback to a render that no longer exists"), a `.ever/agents/eval-sweeper.md` agent-def fixture (tools `[eval, why]`, `context: separate`, `background: true`, mirroring quickstart §7), a `.ever/profiles/staging.yml` overlay fixture (quickstart §9), and a fake `DeployTarget` provider (`FakeDeployTarget` implementing `DeployTargetOps` with a `repointTo` spy and **no** `rebuildOnPromote` member). Depends on T001 contracts being import-resolvable.

- **T006** **[X DONE]** [P] Extend the existing `apps/cli/test/fakes.ts` with the v2 fakes the suite shares — a `FakeKernelBus` exposing the `hookable` instance (to assert hooks register onto the **existing** bus, not a new one — NFR-005), a `FakeMcpServer` advertising one prompt (to assert `/mcp__<server>__<prompt>` discovery — FR-022), and a `FakePolicyGate` recording `PreToolUse` decisions (to assert the gate is reached — FR-020). Reuses the established `test/fakes.ts` seam from `006-cli-console`.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Ops-verb / immutable-render tests

- **T007** **[X DONE]** [P] Write `apps/cli/test/ops/promote-rollback.test.ts` — `promote(id)` and `rollback([id])` call **only** `FakeDeployTarget.repointTo(renderId)`; assert the target has **no** rebuild/re-render entry point on that path (`expect(target).not.toHaveProperty('rebuildOnPromote')`, quickstart §2); `promote` re-enables prod-domain auto-assignment; bare `rollback` reverts to the previous production render; `promote`/`rollback status` report the pending op via `repointStatus()`; undoing a rollback is a `promote`; and a **pruned/missing** render id **fails clearly rather than silently rebuilding**, while `rollback` with no previous production render reports "nothing to roll back to" (FR-002, FR-003, FR-004, acceptance #1/#2, edge cases). Must fail.

- **T008** **[X DONE]** [P] Write `apps/cli/test/ops/deploy-flags.test.ts` — `0 deploy` defaults to preview; `--prod` selects production; `--prebuilt` deploys the **existing** `ever.output/` render **without re-rendering** (assert no render is invoked, FR-005, acceptance #3); `--target=<env>` selects a custom environment (encode the named-custom-env `[NEEDS CLARIFICATION]`, as a TODO/skipped assertion). Must fail.

- **T009** **[X DONE]** [P] Write `apps/cli/test/ops/env.test.ts` — `0 env <ls|add|update|rm|pull|run>` scopes vars across the three environments with per-branch overrides; `env pull` **writes a local env file**; `env run -- <cmd>` injects vars **without writing to disk**; and per-environment **Agent/model selection** resolves from declarative `ever.yml` (cheap local model in preview vs hosted in prod), with secrets referenced **by name** never inlined (FR-006, FR-007, acceptance #4, quickstart §3, NFR-006). Must fail. *(This extends the M2 `list|add|rm|pull` env stub to the full `ls|add|update|rm|pull|run` `EnvOps` surface.)*

- **T010** **[X DONE]** [P] Write `apps/cli/test/ops/link-pull.test.ts` — `0 link` binds the local data repo to a hosted project and `0 pull` pulls project settings + env into config; assert the two remain **distinct commands** (the `vercel link` / `vercel pull` split) and that `0 pull` is distinct from `0 env pull` (encode the collapse-or-keep-split `[NEEDS CLARIFICATION]`, as a TODO/skipped assertion) (FR-008, acceptance #5, edge case). Must fail.

- **T011** **[X DONE]** [P] Write `apps/cli/test/ops/logs-inspect.test.ts` — `0 logs` streams `RenderTrace`s carrying generation **provenance** (`provenance.model`/`version`/`seed` + `cacheHit`), strictly richer than `vercel logs`; `0 logs --follow` streams live; `0 inspect <id>` returns an `InspectReport` (routes, `tierMix`, `resolvedProviders`, source `commit`) and `0 inspect --logs` includes `buildLog` (FR-009, FR-010, NFR-003, acceptance #6, quickstart §4). Must fail.

- **T012** **[X DONE]** [P] Write `apps/cli/test/ops/domains-alias.test.ts` — `0 domains <ls|add|rm>` manages custom domains and `0 alias <deployment> <domain>` attaches/moves a custom or preview URL onto a deployment, both delegating to `DeployTargetOps.domains`/`.alias` (FR-011, acceptance #7, quickstart — the `domains` row this feature adds). Must fail.

- **T013** **[X DONE]** [P] Write `apps/cli/test/ops/one-shot-determinism.test.ts` — every CI ops verb (`deploy`, `promote`, `rollback`, `env`, `logs`, `inspect`, `alias`, `validate`, `agents list`) returns an `OpsVerbResult` with a numeric `exitCode` and machine-readable `json`, and **never opens a prompt** on the one-shot path (`--json` honored where Vercel offers it) (FR-013, NFR-002, acceptance #16, §70.3). Must fail.

- **T014** **[X DONE]** Write `apps/cli/test/ops/no-vendor.test.ts` — assert nothing under `apps/cli/src/ops/` nor the ops command files imports a concrete deploy target (`@ever-zero/plugin-deploy-*`, any Git host SDK, any model vendor SDK, or a hosted-platform billing API); the ops verbs depend on the `DeployTargetOps` **interface** only, resolved by the kernel (CON-001, NFR-001-analog, Principle 8; mirrors `001-plugin-kernel` T050). Must fail until delegation is wired through the interface.

### Console-primitive tests

- **T015** **[X DONE]** [P] Write `apps/cli/test/console/plan-mode.test.ts` — `PermissionMode` now has **five** members including `plan`; entering `plan` (via `/plan` or `/plan <objective>`) produces a `PlanProposal { dataDiff, previewRender:{url}, applied:false }` and **applies nothing** — assert `proposal.applied === false` and a preview **link** (never an iframe) (FR-014, FR-015, acceptance #9, quickstart §6); encode the plan-mode-vs-transient-state `[NEEDS CLARIFICATION]` as a TODO. Must fail (current `permission.ts` has four modes).

- **T016** **[X DONE]** [P] Write `apps/cli/test/console/agents.test.ts` — `0 agents list`/`create` and `/agents` load `.ever/agents/<name>.md` defs validated against `agent-def.schema.json`; each agent carries its **own context window** + a **scoped** tool set; an agent **cannot touch a seam its scope does not grant** nor bypass the active mode/hooks; and a `0 loop`/`0 workflow` may **dispatch a `background: true` agent** as a background worker without blocking the console (FR-016, FR-017, FR-018, acceptance #10, quickstart §7, NFR-004); encode the separate-context-vs-scoped-prompt `[NEEDS CLARIFICATION]` as a TODO. Must fail.

- **T017** **[X DONE]** [P] Write `apps/cli/test/console/hooks.test.ts` — console hooks fire over the **existing** `@ever-zero/kernel` `hookable` bus (assert via `FakeKernelBus` that **no new bus is created** — NFR-005); the event set is `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `PreCompact`; a `PreToolUse` hook returns `allow | deny | ask | defer` and may modify tool input, with `deny`/`ask`/`defer` stopping or gating the write **before** it executes through the `FakePolicyGate` (§58) (FR-019, FR-020, acceptance #11, quickstart §8); encode the MVP-event-subset `[NEEDS CLARIFICATION]` as a TODO. Must fail.

- **T018** **[X DONE]** [P] Write `apps/cli/test/console/profiles.test.ts` — `--profile <name>` applies a named **declarative overlay** on top of `ever.yml` (never `ever.config.ts`); project (`.ever/`) scope overrides/extends user (`~/.ever/`) scope; secrets in an overlay stay **by name**, resolved via the secrets provider, never inlined (FR-021, acceptance #12, quickstart §9, NFR-006). Must fail.

- **T019** **[X DONE]** [P] Write `apps/cli/test/console/mcp-prompts.test.ts` — connected MCP servers' prompts are discovered (via `FakeMcpServer`) and surfaced as `/mcp__<server>__<prompt>` slash commands (e.g. `/mcp__ever__expose_graphql`) alongside built-in / Skill / plugin command types; an MCP prompt is **gated by the one permission model** and cannot bypass the active mode/hooks (FR-022, acceptance #13, quickstart §10, NFR-004). Must fail.

- **T020** **[X DONE]** [P] Write `apps/cli/test/console/rewind.test.ts` — `/rewind` rolls the **data repo + conversation back together** to a `Checkpoint { dataRepoRef, conversationRef }` (not conversation-only) (FR-023, acceptance #14, quickstart §11); encode the `/rewind`-vs-`0 rollback` boundary `[NEEDS CLARIFICATION]` (rolling the session back must NOT silently roll back a live production alias) as a TODO/skipped assertion. Must fail.

- **T021** **[X DONE]** [P] Write `apps/cli/test/teach/memory-verbs.test.ts` — `0 init` scaffolds `.ever/instructions.md` + the journal **in place** (distinct from `create-ever-zero`); `0 memory <edit>` edits the durable guidance file directly (the explicit escape hatch); `0 validate` checks the repo vs schemas and flags stale/contradictory facts and is **read-only** (`report.mutated === false`, never mutates the repo) (FR-024, FR-025, FR-026, acceptance #15, quickstart §12, NFR-008). Must fail. *(`init.ts` exists as an M2 stub; this asserts the in-place teaching-scaffold + `MemoryOps` shape.)*

- **T022** **[X DONE]** [P] Write `apps/cli/test/console/slash-set.test.ts` — the v2 grouped slash-command set is registered and grouped by purpose (Teach / Direct / Inspect / Operate per `SlashCommandSet`), including the new Operate entries `/plan`, `/agents`, `/rewind` plus `/mcp__<server>__<prompt>`, and `/memory` maps to the memory verb (FR-027, §39.1). Encode the custom-commands-vs-Skills `[NEEDS CLARIFICATION]` (whether `.ever/commands/` raw prompts ship at all) as a TODO. Must fail. *(Extends the existing `test/slash-registry.test.ts` coverage with the v2 group.)*

### Cross-cutting governance test

- **T023** **[X DONE]** Write `apps/cli/test/console/one-permission-model.test.ts` — the guard test: a **plugin-contributed console tool** or an **MCP prompt** requesting an elevated capability **cannot bypass** the active permission mode or a `PreToolUse` hook to perform a write the mode/hook would block — every new primitive (plan, sub-agents, hooks, MCP prompts, profiles) routes through the **one** gate (FR-018, FR-029, NFR-004, edge case "contributed tool requesting an elevated capability"; spec §70.4). Depends on the fixtures (T005/T006) and the primitive specs (T015–T019) existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### Ops verbs — the immutable-render layer + DeployTarget delegation

- **T024** **[X DONE]** Implement the immutable-render reference + retention guard in `apps/cli/src/ops/artifact.ts` — resolve an `ImmutableRender` by id from `ever.output/`, expose the `(intent, dataVersion, seed)` pin, and **fail clearly** when a referenced render is pruned/missing (never silently rebuild) (FR-004, data-model "ImmutableRender", edge case). Makes the missing-render assertions in T007 green. Depends on T001, T003.

- **T025** **[X DONE]** Implement `apps/cli/src/ops/deploy-ops.ts` — the thin layer over the **resolved** `DeployTargetOps` provider exposing `deploy`/`promote`/`rollback`/`repointStatus`/`logs`/`inspect`/`domains`/`alias`; promote/rollback call **only** `repointTo(renderId)` (no rebuild entry point on this path); resolve the target through the kernel, never a concrete vendor (FR-001–FR-004, FR-009–FR-011, contract `ops-verbs.ts`, CON-001, Principle 8). Makes T007/T011/T012 green and T014 green. Depends on T024, T001, and the existing `kernel-bridge.ts` resolution seam.

- **T026** **[X DONE]** Implement the three-environment model + per-environment Agent/model scoping in `apps/cli/src/ops/environments.ts` — `Environment ∈ {production, preview, development}`, env-var scoping with per-branch overrides, and the resolved model read from declarative `ever.yml` selection (preview→local, prod→hosted), secrets by name (FR-006, FR-007, FR-012, contract `EnvOps`, NFR-006). Makes T009 green. Depends on T001 and the existing `ever-yml.ts` reader/writer.

- **T027** **[X DONE]** Promote the M2 `promote`/`rollback` command stubs to real delegation — rewrite `apps/cli/src/commands/promote.ts` and `apps/cli/src/commands/rollback.ts` to call `deploy-ops.ts` `promote(id)` / `rollback([id])` + `repointStatus()` for the `status` subcommand, returning a deterministic `OpsVerbResult` (exit code + `--json`); bare `rollback` reverts to the previous render; "nothing to roll back to" on first deploy (FR-002, FR-003, FR-013, acceptance #1/#2). Makes the command-level assertions in T007 + T013 green. Depends on T025.

- **T028** **[X DONE]** [P] Promote the M2 `deploy` command — extend `apps/cli/src/commands/deploy.ts` (base verb owned by `005`) with `--prebuilt` (deploy the existing render, no re-render) and `--target=<env>` flags, delegating to `deploy-ops.ts`; default preview, `--prod` for production (FR-005, acceptance #3). Makes T008 green. Depends on T025, T026. *(Additive flags only — MUST NOT re-spec the base `deploy` flow.)*

- **T029** **[X DONE]** [P] Promote the M2 `env` command — extend `apps/cli/src/commands/env.ts` from `list|add|rm|pull` to the full `ls|add|update|rm|pull|run` `EnvOps` surface, delegating to `environments.ts`; `env pull` writes a local env file, `env run -- <cmd>` injects without writing to disk; keep secrets by name (FR-006, FR-007). Makes the command-level part of T009 green. Depends on T026.

- **T030** **[X DONE]** [P] Promote the M2 `link`/`pull` commands — implement `apps/cli/src/commands/link.ts` (bind repo→project) and `apps/cli/src/commands/pull.ts` (pull settings + env into config) as **distinct** commands delegating to a `ProjectBindingOps` impl in `deploy-ops.ts`; keep `0 pull` distinct from `0 env pull` (FR-008, acceptance #5). Makes T010 green. Depends on T025. *(If `pull.ts` does not yet exist as a stub, create it alongside `link.ts`.)*

- **T031** **[X DONE]** [P] Promote the M2 `logs`/`inspect` commands — rewrite `apps/cli/src/commands/logs.ts` (stream `RenderTrace`s with provenance, `--follow`) and `apps/cli/src/commands/inspect.ts` (`InspectReport`, `--logs` → `buildLog`) to delegate to `deploy-ops.ts` (FR-009, FR-010, NFR-003). Makes the command-level part of T011 green. Depends on T025.

- **T032** **[X DONE]** [P] Promote the M2 `alias` command + add `domains` — rewrite `apps/cli/src/commands/alias.ts` (`<deployment> <domain>`) and create `apps/cli/src/commands/domains.ts` (`<ls|add|rm>`), both delegating to `deploy-ops.ts` (FR-011). Makes the command-level part of T012 green. Depends on T025.

### Console primitives

- **T033** **[X DONE]** Implement the five-mode permission model in `apps/cli/src/console/permission/modes.ts` — re-export/extend the existing four-mode `PermissionMode` from `console/permission.ts` with the fifth `plan` member and the mode-transition rules (reads parallel, edits/builds sequential, allow-rules persist per repo); keep the existing code-shaped-write rejection intact (FR-014, data-model "PermissionMode", §39). Makes the five-member assertion in T015 green. Depends on T001 and the existing `console/permission.ts`.

- **T034** **[X DONE]** Implement `plan` (propose-only) in `apps/cli/src/console/permission/plan-mode.ts` — produce a `PlanProposal { dataDiff, previewRender:{url}, applied:false }` from a batched multi-file data edit + a single preview render, **applying nothing**; the preview is a **link, never an iframe** (FR-015, acceptance #9, quickstart §6, Principle 6). Makes the rest of T015 green. Depends on T033.

- **T035** **[X DONE]** [P] Implement the sub-agent registry in `apps/cli/src/console/agents/registry.ts` — load `.ever/agents/<name>.md` defs, validate front-matter against `agent-def.schema.json`, expose `SubAgentDef { name, description, tools, context, model?, background? }` with each agent's tools as a **scoped subset gated by the permission model** (FR-016, FR-018, contract `SubAgentDef`, NFR-004). Makes the load/scope assertions in T016 green. Depends on T002, T001.

- **T036** **[X DONE]** Implement background-worker dispatch in `apps/cli/src/console/agents/dispatch.ts` — let a `0 loop`/`0 workflow` dispatch a `background: true` agent as a background worker so a long render/eval sweep proceeds without blocking the console, bounded by the existing loop/eval budget (FR-017, §38.2, Principle 10). Makes the dispatch assertions in T016 green. Depends on T035 and the existing `loop-budget.ts`.

- **T037** **[X DONE]** Create the `agents` command — implement `apps/cli/src/commands/agents.ts` (`0 agents <list|create>`) delegating to `registry.ts`, deterministic one-shot output for `list` (FR-016, acceptance #16). Makes the command-level part of T016 + T013 green. Depends on T035.

- **T038** **[X DONE]** Implement the hook event set + bus bridge in `apps/cli/src/console/hooks/events.ts` and `apps/cli/src/console/hooks/bus-bridge.ts` — define the `HookEvent` set (`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `PreCompact`) and register the console hooks onto the **existing** `@ever-zero/kernel` `hookable` instance (via `kernel-bridge.ts`), **not** a parallel event system (FR-019, NFR-005, contract `hook-events.schema.json`). Makes the bus-reuse assertions in T017 green. Depends on T001, T002, and the existing `kernel-bridge.ts`.

- **T039** **[X DONE]** Implement the `PreToolUse` decision path in `apps/cli/src/console/hooks/decision.ts` — a `PreToolUse` hook returns `allow | deny | ask | defer` and may modify tool input **before** execution, routed through the **policy-before-execution gate** (§58); `deny`/`ask`/`defer` stops or gates the write (FR-020, edge case, Principle 6). Makes the rest of T017 green. Depends on T038 and the existing `console/permission.ts` gate (reused, not replaced).

- **T040** **[X DONE]** [P] Implement profile resolution in `apps/cli/src/console/profiles/resolve.ts` — apply a named `--profile <name>` declarative overlay on top of `ever.yml` (never executable), with project (`.ever/`) over user (`~/.ever/`) scope precedence and secrets kept **by name** (FR-021, contract `Profile`, NFR-006). Makes T018 green. Depends on T001 and the existing `ever-yml.ts`.

- **T041** **[X DONE]** Wire `--profile` into the command base + console launch — thread the resolved overlay through `apps/cli/src/base-command.ts` (so any verb honors `--profile`) and `apps/cli/src/commands/config.ts` (`0 config --profile`) and the console entry, so `0 deploy --prod --profile staging` and `0 --profile review` both apply the overlay (FR-021, acceptance #12, quickstart §9). Depends on T040. *(Additive flag on the shared base — MUST NOT re-spec base `config`.)*

- **T042** **[X DONE]** [P] Implement MCP-prompt discovery in `apps/cli/src/console/commands/mcp-prompts.ts` — discover connected MCP servers' prompts (via `@modelcontextprotocol/sdk`) and surface them as `/mcp__<server>__<prompt>` slash commands, registered alongside built-in / Skill / plugin commands in the existing `slash-registry.ts`; each is gated by the one permission model (FR-022, contract `McpPromptCommand`, NFR-004). Makes T019 green. Depends on T001 and the existing `console/slash-registry.ts`.

- **T043** **[X DONE]** [P] Implement checkpoint/rewind in `apps/cli/src/console/session/rewind.ts` — capture a `Checkpoint { dataRepoRef, conversationRef }` and let `/rewind` restore **both the data repo and the conversation together**; explicitly **do not** touch a deployed production alias (the `0 rollback` boundary) (FR-023, contract `Checkpoint`/`RewindOp`, edge case). Makes T020 green. Depends on T001 and the existing `console/session.ts`.

- **T044** **[X DONE]** Register the v2 grouped slash set + `/plan`, `/agents`, `/rewind`, `/memory`, `/mcp__…` in `apps/cli/src/console/slash-registry.ts` — extend the existing registry with the Operate-group additions and the `SlashCommandSet` grouping, dispatching each to its primitive (plan-mode, agents registry, rewind, memory verb, MCP-prompt discovery) (FR-027, §39.1). Makes T022 green. Depends on T034, T037, T042, T043, and (for `/memory`) T046.

### Teaching / memory verbs

- **T045** **[X DONE]** [P] Implement the in-place teaching scaffold for `0 init` — extend `apps/cli/src/commands/init.ts` (M2 stub) to scaffold `.ever/instructions.md` + the teaching journal **in place** in the current repo (distinct from `create-ever-zero`'s new-repo scaffold), via a `MemoryOps.init()` impl (FR-024, contract `MemoryOps`, §24.7). Makes the `init` part of T021 green. Depends on T001 and the existing `journal.ts`.

- **T046** **[X DONE]** [P] Create the `memory` command + `0 validate` — implement `apps/cli/src/commands/memory.ts` (`0 memory <edit>` edits `.ever/instructions.md` directly — the escape hatch) and `apps/cli/src/commands/validate.ts` (`0 validate` checks the repo vs schemas, flags stale/contradictory facts, **read-only**: `mutated: false`, never mutates), both backed by the `MemoryOps` impl (FR-025, FR-026, contract `MemoryOps`, NFR-008, Principle 5). Makes the rest of T021 + the `validate` part of T013 green. Depends on T001, T045.

---

## Phase D — Integration (wire delegation, the bus, the one gate)

- **T047** **[X DONE]** Wire `DeployTarget` resolution end-to-end through `apps/cli/src/kernel-bridge.ts` so every ops verb (`deploy`/`promote`/`rollback`/`logs`/`inspect`/`domains`/`alias`) obtains the `DeployTargetOps` for the active `Environment` from the kernel — `apps/cli` holds the verb shape + immutable-render contract, the resolved provider holds the host-specific re-point/stream/domain calls; assert (via T014) no vendor edge leaks into the CLI (CON-001, Principle 8, plan "Notes"). Depends on T025–T032.

- **T048** **[X DONE]** Route every new console primitive through the **one** permission model + `PreToolUse` policy hook — wire `plan-mode`, `agents/dispatch`, `mcp-prompts`, and `profiles` so each tool invocation passes the `decision.ts` gate before any write; a primitive **widens what the console can do, never what it may bypass** (FR-018, FR-029, NFR-004, §70.4). Makes T023 green. Updates `apps/cli/src/console/tool-host.ts` (the existing tool-invocation seam) + `turn-loop.ts`. Depends on T034, T036, T039, T042.

- **T049** **[X DONE]** Wire the runtime-install plugin-contribution path so the three contribution surfaces — new ops **verbs**, new console **tools**, new **slash commands** — load at runtime via the `@ever-zero/plugin-NAME` manifest and `0 add` wires them with a reviewable `ever.yml` diff and **no core rebuild**, all gated by the one permission model (FR-029, §70.4, Principle 9). Updates `apps/cli/src/plugin.ts` (the existing plugin seam) + the oclif dynamic-command loader. Depends on T044, T048.

- **T050** **[X DONE]** Wire provenance into `0 logs`/`0 inspect` from the render runtime — consume `model/version/seed/cache-hit` from the runtime observability seam (cross-feature to `003-runtime-lifecycle` / `015`-class observability) so the logs verb **reads** provenance rather than inventing it (FR-009, NFR-003, §15.2, plan "Provenance plumbing"). Updates `apps/cli/src/ops/deploy-ops.ts` to thread `RenderTrace.provenance`. Depends on T025, T031.

- **T051** **[X DONE]** Add the CI ops-verb + console e2e under `apps/e2e/` — an end-to-end scenario exercising `0 build → 0 deploy → 0 promote → 0 rollback` against the `FakeDeployTarget` (proving instant re-point, no rebuild) plus a console walkthrough (`/plan` applies nothing, a `--profile` overlay, an `/mcp__…` prompt, `0 validate` read-only), confirming each verb is deterministic + machine-readable in CI (acceptance #16, plan "Testing", quickstart "Done"). Depends on a green Phase C (T024–T046). Touches `apps/e2e/`.

---

## Phase E — Polish (docs, guardrails, edge cases, open clarifications)

- **T052** **[X DONE]** [P] Update `apps/cli/README.md` (and the `0 --help` topic text) from `quickstart.md` — document the v2 ops verbs (build→deploy→promote→rollback with provenance logs) and the console primitives (`/plan`, sub-agents, hooks, profiles, `/mcp__…`, `/rewind`, the teaching verbs), stressing the **immutable-render re-point (no rebuild)** and **data-not-code / page-not-patch** invariants. Docs-only (FR-028).

- **T053** **[X DONE]** [P] Add the "review the page, not the patch" guard test in `apps/cli/test/console/page-not-patch.test.ts` — assert every console primitive (plan, accept-edits via a sub-agent, memory edit) lands a **data** edit (content / `.ever/` guidance / journal) and re-renders, and the existing code-shaped-write rejection (`isCodeShaped`) still fires — a primitive can never write a `.tsx` into the repo (FR-028, Principle 1/2; reuses `console/permission.ts` `assertNotCode`). Edge case / guardrail.

- **T054** **[X DONE]** [P] Add the hosted-platform/billing out-of-scope guard in `apps/cli/test/ops/no-hosted-verbs.test.ts` — assert `0` exposes **none** of `buy`/`blob`/`certs`/`dns`/`firewall`/`cache purge`/`metrics`/`traces`/`usage`/`rolling-release`/`microfrontends`/`webhooks`/`teams`/`project`/`git connect`, keeping the Vercel-parity claim honest (spec "Out of Scope", §62 "Out of scope"). Edge case / guardrail.

- **T055** **[X DONE]** [P] Record the nine open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites, each linked to research.md / plan "Complexity & Risks → Open clarifications" — render retention / rollback depth (`apps/cli/src/ops/artifact.ts`, T024); `0 pull` vs `0 env pull` (`commands/pull.ts`, T030); custom envs / `--target` (`src/ops/environments.ts` + `commands/deploy.ts`, T028); `0 redeploy`/`0 list` parity (`README`/command index); `plan` mode-vs-state (`console/permission/plan-mode.ts`, T034); sub-agent context model (`console/agents/registry.ts`, T035); hook-event MVP subset (`console/hooks/events.ts`, T038); custom-commands-vs-Skills (`console/slash-registry.ts`, T044); `/rewind` vs `0 rollback` (`console/session/rewind.ts`, T043). Docs/comments — routed to Governance before implementation hardens.

---

## Phase F — Additive hardening seams (NEW; documented post-implementation in the alignment pass)

> These tasks were ADDED to record the additive hardening shipped beyond the original contracts (spec FR-030…FR-034, NFR-010…NFR-011; research D11; data-model "Additive shipped seams"). They are numbered T056+ so no existing task is renumbered. Each is **[X DONE]** — shipped + test-backed in `apps/cli` — and removes nothing.

- **T056** **[X DONE]** [P] Deterministic, creds-free **op plan** (FR-030, NFR-010) — `apps/cli/src/ops/plan.ts` (`buildOpPlan`/`planRoutes`/`planTarget`/`planRenders`) and `DeployOps.pullPlan` emit the reviewable plan (routes / resolved target / per-env model / env refs by name / existing render) for `build`/`dev`/`deploy`/`link`/`pull`; `0 deploy` surfaces it on its `plan` field even when no target resolves. Test-backed by `test/ops/plan.test.ts`, `test/ops/pull-plan.test.ts`, `test/ops/environments-resolve.test.ts`.

- **T057** **[X DONE]** [P] **Slash-registry guardrails** (FR-031) — `apps/cli/src/console/slash-registry.ts` `registerStrict` + `BuiltinOverrideError` (built-ins unshadowable), `unregister` (non-built-ins only), register-grouped read-only `help()`/`helpSlashCommand`, and `parse` guidance (no free-text fallthrough). Test-backed by `test/console/slash-registry-extras.test.ts`, `test/slash-registry.test.ts`.

- **T058** **[X DONE]** [P] **Widen-only configurable code-shaped-write rejection** (FR-032, NFR-011) — `apps/cli/src/console/permission.ts` `DEFAULT_CODE_EXTENSIONS` (frozen) + `CODE_EXTENSIONS` (`@deprecated` alias, value preserved) + `PermissionGateOptions.codeExtensions` (widen-only); `console/permission/modes.ts` `FiveModeGate(options)` threads it through; `modeCanWrite`/`isPermissionMode`/`describePermissionMode`/`PERMISSION_MODE_DESCRIPTIONS` helpers. Test-backed by `test/permission.test.ts`, `test/console/permission-extras.test.ts`.

- **T059** **[X DONE]** [P] **PreToolUse decision aggregation** (FR-033) — `apps/cli/src/console/hooks/decision.ts` `DECISION_RANK`/`moreRestrictive`/`aggregateDecisions`/`resolvePreToolUse`/`PreToolOutcome` (most-restrictive wins; gate has final say) and `hooks/events.ts` `hookKey`/`parseHookKey`/`isHookEvent`/`HOOK_KEY_PREFIX`. Test-backed by `test/console/hooks.test.ts`, `test/console/primitive-helpers.test.ts`.

- **T060** **[X DONE]** [P] **Profile secret-leak guard** (FR-034) — `apps/cli/src/console/profiles/resolve.ts` `looksLikeSecretValue`/`assertSecretsByName` (reject an inlined literal secret) + `applyProfile`/`resolveWithProfile` (declarative deep-merge). Test-backed by `test/console/profiles.test.ts`.

---

## Phase G — Now-real seams confirmed in the alignment pass (NEW; documented post-implementation)

> These tasks were ADDED to record three capabilities earlier drafts called deferred/stubbed that are confirmed SHIPPED in `apps/cli` (spec FR-035…FR-037; research D12; data-model "Additive shipped seams"). They are numbered T061+ so no existing task is renumbered. Each is **[X DONE]** — shipped + test-backed — and removes nothing; the residual `TODO(M2)` live halves are named honestly, not faked.

- **T061** **[X DONE]** [P] **Catalog-driven `0 add` resolver** (FR-035) — `apps/cli/src/commands/add.ts` dispatches by KIND: a catalogued SKILL (`@ever-zero/catalog` `isCatalogSkill`) is REALLY installed into `.ever/skills/<name>/SKILL.md` via `installSkill` (catalog-row resolution + level-1 `validateSkillManifest` + byte-stable front-matter + idempotent write through a Node-FS `SkillFileSink`), placed as a FACT (Principle 1); otherwise the name resolves CATALOG-FIRST (`apps/cli/src/package-name.ts` `resolvePluginPackage` → `@ever-zero/catalog` `resolveCatalogPackage`, else `ever-plugin-<name>`) and is wired into `ever.yml` `plugins:` (with `0 remove` reversing it via `withoutPlugin`). Residual `TODO(M2)` live halves: the node_modules package install/uninstall (`commands/{add,remove}.ts`) and the skill-registry levels-2/3 fetch (`installSkill.bodyPending`). Test-backed by `packages/plugins/catalog/test/install.test.ts`, `packages/plugins/catalog/test/resolve.test.ts`, `apps/cli/test/package-name.test.ts`.

- **T062** **[X DONE]** [P] **ToolHost EXECUTES the guarded tool** (FR-036) — `apps/cli/src/console/tool-host.ts` `ToolHost.guard()` gates via `resolvePreToolUse` + the `FiveModeGate`, NEVER calls `invoke` on a `deny`/`ask`/`defer`, and on clear runs `tool.invoke` with the hook-modified input, then `assertNotCode` + RE-gates the actually-produced edit; `ConsoleTool.previewEdit` lets the gate see the real target up front; `ToolHostOptions { gate?, enforceCapabilities? }` are additive (defaults preserve behavior). Test-backed by `test/console/tool-host-execute.test.ts`, `test/console/tool-host-preview-gate.test.ts`, `test/console/tool-host-extras.test.ts`.

- **T063** **[X DONE]** [P] **The gated turn driver is real** (FR-036) — `apps/cli/src/console/turn-loop.ts` `gatedToolSet`/`runTurn` project mounted `ConsoleTool`s into the AI-SDK `ToolSet` with each `execute` routed through `host.guard`, bounded by the §9.1 budget; a gate stop surfaces as a tool error (never a silent bypass). `apps/cli/src/console/launch.ts` `launchConsole(...).submit(input)` drives one streaming turn via `runTurn` with the gated host and DEGRADES GRACEFULLY with no agent (`TurnResult { degraded: true }` + `NO_AGENT_NOTICE`; `SubmitOptions.throwWhenNoAgent` opts into the throw). Residual `TODO(M2)`: the interactive Ink input line + the `prompt`-confirm dialog + the PTY→socket browser relay. Test-backed by `test/console/turn-loop-gated.test.ts`, `test/console/turn-loop-no-agent.test.ts`, `test/console/turn-loop-budget.test.ts`, `test/turn-loop.test.ts`.

- **T064** **[X DONE]** [P] **Realized seams keep the creds-free/live split honest** (FR-037, NFR-010) — confirm the deterministic creds-free halves (catalog resolution + level-1 validation + idempotent SKILL.md write; the gated turn assembly + degrade-not-crash) run without prompting, while every credentialed/infra half not yet wired (node_modules install, skill-registry levels 2/3, interactive Ink shell + browser relay) is marked `TODO(M2)` and never silently faked. Docs/guardrail — traces to the symbols above; no code edited.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001 (contracts barrel) precedes all of Phase B and C. T002 (schemas), T003/T004 (scaffolding), T005/T006 (fixtures/fakes) gate the tests that consume them; T005/T006 depend on T001.
- **TDD ordering:** every Phase B test (T007–T023) is authored *red* before its Phase C counterpart. Specifically: T007→{T024,T025,T027}; T008→T028; T009→{T026,T029}; T010→T030; T011→{T025,T031}; T012→T032; T013→{T027,T037,T046}; T014→{T025,T047}; T015→{T033,T034}; T016→{T035,T036,T037}; T017→{T038,T039}; T018→T040; T019→T042; T020→T043; T021→{T045,T046}; T022→T044; T023→T048.
- **Ops chain:** T024 (artifact/retention) blocks T025 (deploy-ops). T025 blocks T027–T032 (the command promotions) and T047 (resolution wiring) and T050 (provenance). T026 (environments) blocks T028, T029.
- **Console chain:**
  - T033 (five modes) blocks T034 (plan-mode) and feeds T048.
  - T035 (agent registry) blocks T036 (dispatch) and T037 (command).
  - T038 (events/bus-bridge) blocks T039 (decision); T039 feeds T048.
  - T040 (profile resolve) blocks T041 (wiring).
  - T034, T037, T042, T043, T046 all feed T044 (the slash registry).
- **Integration after core:** T047 depends on T025–T032; T048 depends on T034/T036/T039/T042 and makes T023 green; T049 depends on T044+T048; T050 depends on T025/T031; T051 depends on a green Phase C.
- **Polish last:** T052–T055 depend on a green Phase C/D (the surface they document, guard, or annotate must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 contracts barrel exists):**
```
T002 [P]  schemas + ajv dep
T003 [P]  src/ops/* stubs
T004 [P]  src/console/{permission,agents,hooks,commands,session,profiles}/* stubs
T005 [P]  test/fixtures/034/* (render, missing-render, agent-def, profile, FakeDeployTarget)
T006 [P]  test/fakes.ts v2 fakes (bus, MCP, policy gate)
```
Different files, no shared state — run together.

**Batch 2 — Tests-first, written red in parallel (after T004 + T005 + T006):**
```
T007 [P]  test/ops/promote-rollback.test.ts
T008 [P]  test/ops/deploy-flags.test.ts
T009 [P]  test/ops/env.test.ts
T010 [P]  test/ops/link-pull.test.ts
T011 [P]  test/ops/logs-inspect.test.ts
T012 [P]  test/ops/domains-alias.test.ts
T013 [P]  test/ops/one-shot-determinism.test.ts
T015 [P]  test/console/plan-mode.test.ts
T016 [P]  test/console/agents.test.ts
T017 [P]  test/console/hooks.test.ts
T018 [P]  test/console/profiles.test.ts
T019 [P]  test/console/mcp-prompts.test.ts
T020 [P]  test/console/rewind.test.ts
T021 [P]  test/teach/memory-verbs.test.ts
T022 [P]  test/console/slash-set.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T014 + T023 follow once these exist.)

**Batch 3 — Independent command promotions (after T025/T026 exist, while the chains proceed):**
```
T028 [P]  commands/deploy.ts  (--prebuilt/--target)
T029 [P]  commands/env.ts     (ls|add|update|rm|pull|run)
T030 [P]  commands/{link,pull}.ts
T031 [P]  commands/{logs,inspect}.ts
T032 [P]  commands/{alias,domains}.ts
```
Distinct command files; they converge only at T047 (resolution wiring).

**Batch 4 — Independent console + teaching modules (after T001, alongside the chains):**
```
T040 [P]  console/profiles/resolve.ts
T042 [P]  console/commands/mcp-prompts.ts
T043 [P]  console/session/rewind.ts
T045 [P]  commands/init.ts (in-place scaffold)
T046 [P]  commands/{memory,validate}.ts
```
No shared file; they converge at T044 (slash registry) / T048 (one gate).

**Batch 5 — Polish (after Phase C/D green):**
```
T052 [P]  README + --help
T053 [P]  test/console/page-not-patch.test.ts
T054 [P]  test/ops/no-hosted-verbs.test.ts
T055 [P]  NEEDS-CLARIFICATION TODOs
```
