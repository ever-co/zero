# Feature Specification: CLI ops verbs + console primitives

**Feature Key**: `034-cli-ops-verbs` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §38 / Table 20 (the conventional command surface, the full ops set), §38.1 / Table 30 (teaching verbs incl. `0 init` / `0 memory` / `0 validate`), §38.2 / Table 31 (`0 agents`, sub-agents dispatched by loops/workflows), §39 (the agentic console: the five-mode permission model, slash commands, `/rewind`, status footer), §39.1 (slash commands in the console — `/plan`, `/agents`, `/mcp__<server>__<prompt>`), §62 / Table 33 (environments, previews & the ops CLI; promote/rollback act on the immutable `ever.output/` render), §70.1 / Table (the complete command surface, incl. `--profile`), §70.2 (the console capabilities: Plan mode / Sub-agents / Hooks / Config & profiles / Memory rows), §70.4 (the CLI extends at runtime), §70.5 (the operational surface). Research: the design (Vercel verb → `0` mapping) (Claude Code / Codex primitive → `0` console mapping). Constitution: Principle 1 (facts, never code), 2 (Agent is the handler), 3 (deterministic output), 8 (everything swappable), 9 (plugins install at runtime), 10 (reviewable, reversible commits).

## Summary

The `0` binary already has two faces — the conventional framework verbs and the Ink agentic console (`005-cli-verbs`, `006-cli-console`). This feature adds the **v2 parity layer** on both faces, so the verbs and console commands are familiar, while every action stays inside Ever Zero's data-repo-of-facts model.

On the **ops side**, it brings the full deployment-lifecycle verb set to `0`: `env`, `link`, `pull`, `promote`, `rollback`, `logs`, `inspect`, `domains`, `alias` — with a three-environment model (production / preview / development), and `--prebuilt` / `--target` deploy flags. The one semantic twist: Ever Zero's immutable artifact is a *rendered* output (`ever.output/`, the Build-Output-API analog), not source — so `0 promote` and `0 rollback` are **instant alias re-points against an existing immutable render, never a rebuild**, and `0 logs` / `0 inspect` carry generation provenance (model / version / seed / cache-hit).

On the **console side**, it adds the agentic-console primitives: a fifth **`/plan` (propose-only) permission mode**; **specialist sub-agents** under `.ever/agents/` (own context window + scoped tool set) managed by `/agents` and dispatched by loops/workflows; **console hooks** over the kernel lifecycle bus (`SessionStart`, `UserPromptSubmit`, `PreToolUse` / `PostToolUse`, `Stop`, `PreCompact`); **named profiles** (`--profile`, project `.ever/` + user `~/.ever/` scope); **MCP-server prompts surfaced as `/mcp__<server>__<prompt>`**; **checkpoint/`/rewind`**; and the **teaching verbs `0 init` / `0 memory` / `0 validate`** that name the memory primitive both vendor CLIs now make first-class.

The load-bearing invariant from §70.2 holds across the whole feature: every ops verb acts on an immutable render or a declarative `ever.yml` selection, and every console primitive edits **data** (facts under content, guidance under `.ever/`) and re-renders — never code in a working tree. The review surface is the rendered page, not a patch.

As shipped in `apps/cli`, the feature additively hardens this surface: every ops verb separates a deterministic, creds-free **op plan** (routes / resolved target / per-env model / env refs by name / existing render) from its live half (FR-030, NFR-010); the console slash registry makes built-ins unshadowable while keeping non-built-ins removable and `/help` register-grouped (FR-031); the code-shaped-write rejection is configurable widen-only with a `@deprecated` alias kept (FR-032, NFR-011); multiple `PreToolUse` hooks fold to the most-restrictive decision through the one gate (FR-033); and `--profile` overlays actively reject inlined secrets (FR-034). None of these widen what the console may *bypass* — they only make the existing invariants enforceable and reviewable.

## User Scenarios & Testing

### Primary user story

As an operator and author of an Ever Zero site, I want the deployment-lifecycle verbs to behave predictably in CI — `0 env`, `0 link`, `0 pull`, `0 promote`, `0 rollback`, `0 logs`, `0 inspect`, `0 domains`, `0 alias` — across production / preview / development, so my muscle memory and CI snippets port with zero translation; and inside the `0` console I want the agentic primitives Claude Code and Codex made standard — a `/plan` propose-only mode, specialist sub-agents I manage with `/agents`, console hooks that gate edits, named `--profile` overlays, MCP prompts as `/mcp__<server>__<prompt>` slashes, `/rewind` checkpoints, and named memory verbs (`0 init` / `0 memory` / `0 validate`) — all adapted so they teach a model and edit a data repo of facts, never code, with promote/rollback acting on an existing immutable render rather than a rebuild.

### Acceptance Scenarios — Ops verbs (§62 / §38 / §70.1)

1. **Given** a linked project with a current production deployment and a previous immutable render, **When** the operator runs `0 rollback`, **Then** the production alias is **re-pointed at the previous immutable render with no re-render / no rebuild**, and `0 rollback status` reports the pending operation (analogue `vercel rollback`; §62 Table 33).

2. **Given** an existing immutable render identified by id/URL, **When** the operator runs `0 promote <id>`, **Then** the production alias is **re-pointed at that render instantly (no rebuild)**, prod-domain auto-assignment is re-enabled, and `0 promote status` reports the pending operation (analogue `vercel promote`; §62).

3. **Given** an existing `0 build` output in `ever.output/`, **When** the operator runs `0 deploy --prebuilt`, **Then** that already-rendered artifact is deployed **without re-rendering**; and `0 deploy --target=<env>` selects a custom environment (§38 Table 20, §62 Table 33).

4. **Given** three environments (production / preview / development), **When** the operator runs `0 env <ls|add|update|rm|pull|run>`, **Then** env vars — and the Agent/model selection itself — scope per environment (a cheap local model in preview, hosted in prod) with per-branch overrides; `0 env pull` writes a local env file and `0 env run -- <cmd>` injects vars without writing to disk (§62).

5. **Given** a data repo and a hosted project, **When** the operator runs `0 link` then `0 pull`, **Then** `0 link` binds the local repo to the project and `0 pull` pulls project settings + env into config — the two are distinct commands (the `vercel link` / `vercel pull` split; §62 Table 33).

6. **Given** a deployed site, **When** the operator runs `0 logs`, **Then** it streams request + Agent-render traces that include generation **provenance** (model / version / seed / cache-hit per §15.2); `0 logs --follow` streams runtime live; `0 inspect <id>` shows one deployment's metadata (routes, tier mix, providers resolved, source commit) and `0 inspect --logs` shows render logs (§62 Table 33, §70.5).

7. **Given** a deployment, **When** the operator runs `0 domains` / `0 alias`, **Then** custom-domain management and custom/preview URL attachment work (analogue `vercel domains` / `vercel alias`; §62 Table 33 — the row this feature adds to close the brief-03 gap).

8. **Given** a self-improvement PR (§14), **When** it renders into its own **preview** environment, **Then** the reviewer opens it as a link (never an iframe, §9.4), diffs it (humans read HTML, agents diff the Markdown/JSON), and only then runs `0 promote` to make it live (§62 — previews are how self-improvement is reviewed).

### Acceptance Scenarios — Console primitives (§39 / §39.1 / §70.2)

9. **Given** the console is open, **When** the user enters `/plan` (or `/plan <objective>`), **Then** the agent enters a fifth, **propose-only** permission mode that produces a batched **data diff + a preview render and applies nothing** — the §70.2 "review the page, not the patch" acceptance taken to its limit — distinct from read-only / accept-edits / prompt / bypass (§39, §39.1, §70.2 "Plan mode" row).

10. **Given** specialist agents defined under `.ever/agents/`, **When** the user runs `/agents` (or `0 agents <list|create>`), **Then** each agent has its **own context window and a scoped tool set**, and a `0 loop` / `0 workflow` may **dispatch one as a background worker** so a long render or eval sweep proceeds without blocking the console (§38.2 Table 31, §70.2 "Sub-agents" row).

11. **Given** console hooks declared for the repo, **When** a console turn runs, **Then** the cross-vendor lifecycle events fire over the **kernel bus** — `SessionStart`, `UserPromptSubmit`, `PreToolUse` / `PostToolUse`, `Stop`, `PreCompact` — and `PreToolUse` can `allow | deny | ask | defer` (and modify tool input) **before** a write executes, routed through the policy-before-execution gate (§58) (§70.2 "Hooks / lifecycle" row, §16).

12. **Given** a `--profile <name>` overlay and project (`.ever/`) + user (`~/.ever/`) config scope, **When** the user runs any verb or opens the console with `--profile staging`, **Then** the named config overlay is applied on top of `ever.yml` (the Codex `config.toml` profiles analogue) (§70.1 `0 config --profile`, §70.2 "Config & profiles" row).

13. **Given** connected MCP servers, **When** the console lists commands, **Then** each server's prompts are surfaced as `/mcp__<server>__<prompt>` slash commands (e.g. `/mcp__ever__<prompt>`), dynamically discovered, alongside built-in, Skill, and plugin commands (§39, §39.1, §64, §70.2 "MCP" row).

14. **Given** a session that has progressed several turns, **When** the user runs `/rewind`, **Then** the **data repo + conversation roll back together to a prior checkpoint**, so teaching is a continuing conversation, not a one-shot (§39 "Durable sessions").

15. **Given** a project being onboarded, **When** the user runs `0 init`, **Then** it scaffolds `.ever/instructions.md` + the teaching journal in place (the `CLAUDE.md` / `AGENTS.md` analogue); `0 memory <edit>` edits that durable guidance file directly; and `0 validate` checks the data repo against its schemas and flags stale or contradictory facts (read-only) (§38.1 Table 30, §70.1).

16. **Given** the same primitives in headless form, **When** they run as one-shot verbs in CI (`0 promote`, `0 rollback`, `0 env`, `0 validate`, `0 agents list`), **Then** each does exactly one thing, exits with a status code, prints machine-readable output, and never opens a prompt (§70.3 "One-shot verbs").

### Acceptance Scenarios — Additive hardening seams (documented from the shipped implementation)

17. **Given** an Ever Zero repo with **no** resolved `DeployTarget` (no live creds), **When** the operator runs `0 deploy`, **Then** the verb still returns a deterministic, machine-readable **op plan** — routes, resolved target name, per-environment model, env refs by name, and the existing immutable render — and a clear "no target" reason on the live half, never a silent fake and never a prompt (FR-030, NFR-010).

18. **Given** the console slash registry, **When** a plugin/user/MCP contribution attempts to register a command whose name shadows a built-in, **Then** the strict-registration path throws `BuiltinOverrideError` and the built-in is preserved; a non-built-in command MAY be unregistered; `/help` lists every registered command grouped by register; malformed `/name` input is rejected with guidance and never falls through to a prompt (FR-031).

19. **Given** the permission gate constructed with a broader `codeExtensions` set, **When** it evaluates a write, **Then** it rejects the union of the default set and the override (widen-only); constructed with no args it preserves the exact historical default, and `CODE_EXTENSIONS` still resolves to `DEFAULT_CODE_EXTENSIONS` (FR-032, NFR-011).

20. **Given** several `PreToolUse` hooks objecting to one write, **When** the console resolves the turn, **Then** the decisions fold to the most-restrictive outcome (`deny > ask > defer > allow`), the (possibly hook-modified) input routes through the one policy gate, and even an `allow` is still subject to the active mode + the code-shaped rejection (FR-033, NFR-004).

21. **Given** a `--profile` overlay that inlines a literal secret value, **When** it is loaded, **Then** loading fails clearly with a secrets-by-name error rather than applying the overlay; an overlay can also be validated independently of loading (FR-034, NFR-006).

### Edge Cases

- **Promote/rollback to a render that no longer exists** (pruned/expired immutable artifact): the verb must fail clearly rather than silently rebuild — the contract is *re-point an existing render*, never re-render. [NEEDS CLARIFICATION: retention window for immutable `ever.output/` renders, and whether `0 rollback` further back than the previous render requires a tier/plan — Vercel gates this behind Pro.]
- **`0 rollback` with no previous production render** (first deploy): must report "nothing to roll back to," not error opaquely.
- **`0 pull` vs `0 env pull` overlap**: Vercel has both `vercel pull` (settings+env → `.vercel/`) and `vercel env pull` (env → `.env.local`). [NEEDS CLARIFICATION: whether Ever Zero keeps the two-command split or collapses to one `0 pull`, given the data-repo-is-facts model may not need a `.vercel/`-style local settings cache.]
- **Custom environments beyond the three** (`--target=staging`): §62 commits to exactly three environments; `--target` selects a custom one. [NEEDS CLARIFICATION: whether named custom environments (and a `0 target` verb) are in scope or whether three + per-PR previews is deliberately the whole model.]
- **`0 redeploy` / `0 list` parity**: neither appears in §38/§62/§70.1. [NEEDS CLARIFICATION: whether `redeploy` is redundant given the promote/self-improvement loop, and whether `0 logs`/dashboard already cover `list`.]
- **`/plan` vs `prompt`/`accept-edits` overlap**: `prompt` already confirms each write; `/plan` *batches* a multi-file proposal + a single preview render and applies nothing. [NEEDS CLARIFICATION: whether `plan` is a fifth permission *mode* or a transient state layered over the existing four — the CLIs treat plan as a mode/state, not a permission tier.]
- **Sub-agent context & tool scoping**: [NEEDS CLARIFICATION: whether an Ever Zero specialist agent is a separate model context or a scoped prompt over the same data repo, and whether `.ever/agents/` needs per-agent tool/permission scoping to gate which seams an agent may touch.]
- **Hook surface scope for the MVP console**: full 12-event parity may be over-scope. [NEEDS CLARIFICATION: which subset (likely `PreToolUse`/`PostToolUse` for the policy gate + `SessionStart`) is in the first console vs. deferred behind the existing kernel bus.]
- **A contributed console tool or MCP prompt requesting an elevated capability** must not bypass the active permission mode or hooks to perform a write the mode/hook would block (§40, §70.4 — gated by the one permission model).
- **`/rewind` after a deploy**: rolling the data repo + conversation back must not silently roll back a live production alias; the relationship between `/rewind` (session/data) and `0 rollback` (production alias) must be explicit. [NEEDS CLARIFICATION: whether `/rewind` is purely local-session or can affect a deployed alias.]
- **Custom slash commands vs Skills**: both vendors deprecated raw custom-prompt files toward Skills. [NEEDS CLARIFICATION: whether Ever Zero ships the `.ever/commands/` raw-prompt path at all or makes Skills (SKILL.md) the only custom-command unit.]

## Requirements

### Functional Requirements — Ops verbs

- **FR-001**: `0` MUST expose the full deployment-lifecycle verb set — `env`, `link`, `pull`, `promote`, `rollback`, `logs`, `inspect`, `domains`, `alias` — with the names the Vercel CLI uses, so muscle memory and CI snippets port with zero translation (§38 Table 20, §62 Table 33).

- **FR-002**: `0 promote <id>` MUST re-point the production alias at an existing immutable render **instantly, with no rebuild and no re-render**; it MUST re-enable production-domain auto-assignment; and `0 promote status` MUST report the pending operation (§62 — "instant alias re-point, no re-render; status reports the pending operation").

- **FR-003**: `0 rollback [id]` MUST re-point production to a prior immutable render **instantly, with no rebuild**; bare `0 rollback` reverts to the previous production render and `0 rollback status` reports the pending operation; undoing a rollback is `0 promote` (§62 Table 33).

- **FR-004**: Promote and rollback MUST act on the **immutable rendered artifact** (`ever.output/`, the Build-Output-API analog), never on source and never by rebuilding — a bad release MUST be a one-command revert (§62; Constitution Principle 1 — the data repo stays code-free; Principle 3 — the render is the pinned immutable artifact).

- **FR-005**: `0 deploy` MUST default to preview and take `--prod` for production, plus `--prebuilt` (deploy an existing `0 build` render without re-rendering) and `--target=<env>` (select a custom environment) (§38 Table 20, §62 Table 33).

- **FR-006**: `0 env <ls|add|update|rm|pull|run>` MUST manage env vars across the three environments (production / preview / development) with per-branch overrides; `0 env pull` MUST write a local env file and `0 env run -- <cmd>` MUST inject vars without writing to disk (§62).

- **FR-007**: Env scoping MUST extend to the **Agent/model selection itself** — the resolved model is per-environment (e.g. a cheap local model in preview, a hosted model in prod), expressed as declarative `ever.yml` selection, not code (§62; Constitution Principle 8 — the Agent is one swappable provider; Principle 1).

- **FR-008**: `0 link` MUST bind the local data repo to a hosted project, and `0 pull` MUST pull project settings + env into config; the two MUST remain distinct commands (the `vercel link` / `vercel pull` split) (§62 Table 33, §70.5).

- **FR-009**: `0 logs` MUST stream request + Agent-render traces that carry generation **provenance** (model / version / seed / cache-hit per §15.2); `0 logs --follow` MUST stream runtime live (§62 Table 33, §70.5; Constitution Principle 5 — output carries provenance).

- **FR-010**: `0 inspect <id>` MUST show one deployment's metadata — routes, tier mix, providers resolved, source commit — and `0 inspect --logs` MUST show render/build logs (§62 Table 33, §70.1, §70.5).

- **FR-011**: `0 domains` MUST provide custom-domain management and `0 alias <deployment> <domain>` MUST attach/move custom and preview URLs onto a deployment (§38 Table 20, §62 Table 33 — the `domains` row this feature adds).

- **FR-012**: The three-environment model MUST be first-class from day 0 — **production** (the live alias), **preview** (every data-repo branch / self-improvement PR gets its own immutable deployment at a unique URL), and **development** (`0 dev`) — and previews MUST be how a self-improvement PR is reviewed before promotion (§62; Constitution Principle 10 — reviewable, reversible).

- **FR-013**: The ops verbs that an operator runs in CI (`build`, `deploy`, `promote`, `rollback`, `env`, `logs`, `inspect`, `alias`) MUST each be a one-shot verb: deterministic, exiting with a status code, printing machine-readable output, never opening a prompt (§70.3; Constitution Principle 3 — deterministic output).

### Functional Requirements — Console primitives

- **FR-014**: The console permission model MUST add a fifth mode, **`plan` (propose-only)**, alongside `read-only`, `accept-edits`, `prompt`, and `bypass`. In `plan` mode the agent produces a batched **data diff + a preview render and applies nothing** (§39, §39.1, §70.2 "Plan mode").

- **FR-015**: `/plan` (in the console) and `0 plan`/the `plan` mode (headless) MUST be the propose-only entry point — "show the data diff + the page it would render, apply nothing" — the native fit for Ever Zero's "review the page, not the patch" thesis (§70.2, §39.1).

- **FR-016**: The console MUST support **specialist sub-agents** defined under `.ever/agents/`, each with its **own context window and a scoped tool set**, managed by `/agents` and `0 agents <list|create>` (§38.2 Table 31, §39.1, §70.1, §70.2 "Sub-agents").

- **FR-017**: A `0 loop` or `0 workflow` MUST be able to **dispatch a specialist sub-agent as a background worker** so a long render, an eval sweep, or a background refresh proceeds without blocking the console (§38.2; Constitution Principle 10 — eval/budget-bounded).

- **FR-018**: A specialist agent's tool set MUST be **scoped under the same permission model** as the console — an agent MUST NOT be able to touch a seam its scope does not grant, and MUST NOT bypass the active permission mode or hooks (§70.4 — "all governed by the one permission model"; Constitution Principle 9 — least privilege).

- **FR-019**: The console MUST expose a **hook surface over the kernel lifecycle bus** mirroring the cross-vendor event set — at least `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `PreCompact` — so a repo can gate and observe console edits (§70.2 "Hooks / lifecycle"; reusing the §31 kernel bus).

- **FR-020**: A `PreToolUse` hook MUST be able to `allow | deny | ask | defer` and modify tool input **before** a write executes, routed through the policy-before-execution gate (§58) — so console hooks are the per-session governance layer, never a bypass of safety (§70.2; Constitution Principle 6 — nothing executes until the policy gate clears).

- **FR-021**: The CLI and console MUST support **named profiles** via `--profile <name>` — a named config overlay applied on top of `ever.yml` — with **project (`.ever/`) and user (`~/.ever/`) config scope** (the Codex `config.toml` profiles analogue) (§70.1 `0 config --profile`, §70.2 "Config & profiles").

- **FR-022**: The console MUST surface connected MCP-server prompts as **`/mcp__<server>__<prompt>`** slash commands (e.g. `/mcp__ever__<prompt>`), dynamically discovered from connected servers, alongside built-in, Skill, plugin, and MCP-prompt command types (§39, §39.1, §64, §70.2 "MCP").

- **FR-023**: The console MUST support **checkpoint / `/rewind`** — rolling the **data repo + conversation back together** to a prior checkpoint — as part of durable sessions alongside resume and compaction (§39 "Durable sessions").

- **FR-024**: `0 init` MUST scaffold `.ever/instructions.md` + the teaching journal **in place** in the current repo (the `CLAUDE.md` / `AGENTS.md` analogue), distinct from `create-ever-zero`'s new-repo scaffold (§38.1 Table 30, §70.1, §24.7).

- **FR-025**: `0 memory <edit>` (and `/memory` in the console) MUST edit the durable guidance file `.ever/instructions.md` directly — the named memory primitive both vendor CLIs make first-class (§38.1 Table 30, §70.1).

- **FR-026**: `0 validate` (and `/eval`/`/review` context where relevant) MUST check the data repo against its schemas and flag stale or contradictory facts, **read-only** — it MUST NOT mutate the repo (§38.1 Table 30, §70.1; Constitution Principle 5 — grounding/validation; Principle 3).

- **FR-027**: The full v2 slash-command set MUST be available in the console, grouped by purpose — Teach (`/fact`, `/correct`, `/forget`, `/prefer`, `/always`, `/never`, `/tone`, `/learn`, `/connect`), Direct (`/goal`, `/loop`, `/workflow`), Inspect (`/why`, `/sources`, `/diff`, `/undo`, `/review`, `/eval`, `/usage`), Operate (`/preview`, `/deploy`, `/mode`, `/plan`, `/agents`, `/compact`, `/context`, `/resume`, `/model`, `/effort`, `/clear`), plus `/mcp__<server>__<prompt>` and custom commands (§39.1).

- **FR-028**: Each new console primitive MUST keep the load-bearing invariant: it edits **data** in the repo (facts under content, guidance under `.ever/`) and re-renders — never a hand-written component — and the primary review surface is the **rendered page**, not a patch (§70.2; Constitution Principle 1, Principle 2).

- **FR-029**: All three plugin contribution surfaces (new verbs, new console tools, new slash commands) MUST be **governed by the one permission model** and loaded at runtime via the `@ever-zero/plugin-NAME` manifest — `0 add` wires them with a reviewable `ever.yml` diff and no core rebuild (§40, §70.4; Constitution Principle 9). *(Implemented and additively extended — `0 add` now dispatches by KIND through the Ever Zero catalog; see FR-035. The `ever.yml` `plugins:` wiring half of `0 add`/`0 remove` is real (`commands/{add,remove}.ts` via `withPlugin`/`withoutPlugin`); the node_modules package install/uninstall that makes a contributed `0 <topic>:<cmd>` appear/disappear in `--help` is the residual `TODO(M2)` live half.)*

- **FR-030 (additive — deterministic no-infra op plan)**: Every ops verb that can run without live credentials (`build`, `dev`, `deploy`, `link`, `pull`) MUST be able to emit a **deterministic, side-effect-free op plan** — the routes a render WOULD produce (a cheap no-model content scan), the resolved deploy-target name, the per-environment model selection, the env-var references in scope (by name only), and the existing immutable render for the environment — so a creds-less CI environment still gets a reviewable plan and another agent can drive `0` headless. The live half (mint a token, upload bytes, start the dev server) is the resolved provider's and is marked `TODO(infra)`; the plan half is real and deterministic (§70.3; FR-013, NFR-002; realized by `apps/cli/src/ops/plan.ts` `buildOpPlan`/`planRoutes`/`planTarget`/`planRenders`, surfaced on `0 deploy`'s `plan` field and `DeployOps.pullPlan`). This additively documents the shipped creds-free planning seam.

- **FR-031 (additive — built-in slash commands are unshadowable; non-built-ins are removable)**: The console slash registry MUST protect built-in commands — a plugin/user/MCP contribution MUST NOT be able to shadow or remove a `source: "builtin"` command (the "built-ins cannot be removed" invariant of §39.1), enforced by a strict-registration path that throws on an attempted override; re-registering the same built-in (idempotent boot) is allowed. A **non**-built-in (plugin/user/MCP) command MAY be unregistered. A built-in `/help` command MUST render a deterministic, register-grouped (teach → direct → inspect → operate) listing of every registered command — including plugin/user/MCP contributions — read-only. Malformed `/name` input MUST be rejected with guidance and MUST NEVER fall through to a free-text prompt (§39.1; realized by `slash-registry.ts` `registerStrict`/`BuiltinOverrideError`/`unregister`/`help`/`helpSlashCommand`/`parse`). This additively documents the shipped registry guardrails.

- **FR-032 (additive — configurable, widen-only code-shaped-write rejection)**: The permission gate's code-shaped-write rejection (Principle 1) MUST keep its historical default extension set (`DEFAULT_CODE_EXTENSIONS` — `.ts/.tsx/.js/.jsx/.mjs/.cjs/.vue/.svelte/.astro`, frozen) AND MUST accept an optional construction-time `codeExtensions` override that can only **widen** what is rejected, never weaken it; the no-arg constructor preserves the exact original behavior. The historical export name `CODE_EXTENSIONS` MUST remain as a `@deprecated` alias of `DEFAULT_CODE_EXTENSIONS` (no public symbol removed). The `FiveModeGate` MUST thread the same options to the underlying `PermissionGate` (§39, NFR-001; realized by `console/permission.ts` `PermissionGateOptions`/`DEFAULT_CODE_EXTENSIONS`/`CODE_EXTENSIONS` and `console/permission/modes.ts` `FiveModeGate`). This additively documents the shipped hardening seam.

- **FR-033 (additive — PreToolUse decision aggregation, most-restrictive-wins)**: When more than one `PreToolUse` hook objects to a write, the console MUST fold their decisions to the single **most-restrictive** outcome with the precedence `deny > ask > defer > allow`, then route the (possibly hook-modified) input through the one policy gate — and even an `allow` from a hook MUST still be subject to the active permission mode + the code-shaped rejection (a hook widens governance, never opens a bypass). The decision rank, the pairwise reducer, and the multi-hook aggregator are exposed for consistent comparison; a namespaced bus key MUST be recoverable back to its `HookEvent` (§58, §70.2; FR-020, NFR-004; realized by `console/hooks/decision.ts` `DECISION_RANK`/`moreRestrictive`/`aggregateDecisions`/`resolvePreToolUse`/`PreToolOutcome` and `console/hooks/events.ts` `hookKey`/`parseHookKey`/`isHookEvent`/`HOOK_KEY_PREFIX`). This additively documents the shipped multi-hook resolution seam.

- **FR-034 (additive — profile secrets-by-name guard)**: Profile-overlay loading MUST actively **reject an inlined secret value** — a long, space-free run of token characters that does not take the by-name reference shape — surfacing a clear error, so an operator cannot accidentally commit a literal secret into a `--profile` overlay; the guard MUST be exposed so an overlay can be validated independently of loading, and overlays MUST be applied by a declarative deep-merge over `ever.yml` (never executable) (NFR-006, §33, Principle 9; realized by `console/profiles/resolve.ts` `looksLikeSecretValue`/`assertSecretsByName`/`loadProfile`/`applyProfile`/`resolveWithProfile`). This additively documents the shipped secret-leak guard.

- **FR-035 (additive — catalog-driven `0 add` resolver; implemented, with a named live half)**: `0 add <name>` MUST dispatch by **install KIND** through the Ever Zero catalog (027-agentic-primitives §72.8). When `<name>` is a catalogued **Skill** (`@ever-zero/catalog` `isCatalogSkill`), `0 add` MUST **really install it** into `.ever/skills/<name>/SKILL.md` via `@ever-zero/catalog` `installSkill` — IMPLEMENTED and deterministic: it resolves the catalog row, validates the level-1 manifest (`validateSkillManifest`, fails loud on a malformed name/description rather than writing a broken skill), renders byte-stable open-format YAML front-matter, and writes idempotently through an injected `SkillFileSink` (`apps/cli` supplies a Node-FS sink; the catalog package keeps no `node:fs` edge). A Skill installs as a **fact** under `.ever/skills/`, never into `ever.yml` (Principle 1). Otherwise `<name>` MUST resolve **catalog-first** to its real package (`package-name.ts` `resolvePluginPackage` → `@ever-zero/catalog` `resolveCatalogPackage`: a curated alias → its real `@ever-zero/*` package, e.g. `ui`→`@ever-zero/plugin-ui`, `mcp`→`@ever-zero/proto-mcp`; an already-qualified reference unchanged; an unknown bare name → the `ever-plugin-<name>` community fallback) and be wired into `ever.yml` `plugins:` as a reviewable data diff. The residual **live halves** remain honestly `TODO(M2)`: (a) the node_modules package install/uninstall that surfaces a contributed `0 <topic>:<cmd>` in `--help` (`commands/{add,remove}.ts`), and (b) the skill-registry fetch of disclosure levels 2/3, surfaced as `installSkill`'s `bodyPending: true` (the installed SKILL.md is a valid Agent-Skills artifact from level-1 immediately). This additively documents the shipped catalog-based `0 add` resolver (realized by `commands/add.ts`, `package-name.ts`, `@ever-zero/catalog` `installSkill`/`isCatalogSkill`/`resolveCatalogPackage`).

- **FR-036 (additive — the console tool host EXECUTES the guarded tool; the gated turn driver is real)**: The console MUST not merely *gate* a contributed/MCP/sub-agent tool call but, once the PreToolUse hooks + the one permission gate clear, **execute it** through the same single seam. `ToolHost.guard()` (the ONLY path a contributed tool reaches the agent) MUST: route the call through `resolvePreToolUse` (most-restrictive-wins; FR-033) and the `FiveModeGate`; on a `deny`/`ask`/`defer` NEVER call `invoke`; on clear, run `tool.invoke` with the **possibly hook-modified** effective input; then assert the produced `RepoEdit` is **not-code** and RE-gate it against the actually-produced edit (so `prompt`-mode confirmation / a `deny` / a standing allow-rule apply to the REAL write, not just a pre-declared preview) — the gate widens DOING, never BYPASS (NFR-004, Principle 1/6). A tool MAY declare the concrete edit it intends via the optional `ConsoleTool.previewEdit(args, ctx)` so the gate sees the real target/path BEFORE any side effect (a tool that omits it keeps the historical synthetic probe edit — additive). `ToolHostOptions` MUST be additive: `gate?: PermissionGateOptions` threads the widen-only code-extension set through to the underlying gate, and `enforceCapabilities?: boolean` (default `false`, preserving historical advisory capabilities) opts into a least-privilege check that stops a write/build/deploy tool whose KIND is not in its own declared `capabilities`. The turn driver MUST hand the agent the **gated** toolset: `console/turn-loop.ts` `gatedToolSet(host, ctx)` projects each mounted `ConsoleTool` into the AI-SDK `ToolSet` with `execute` routed through `host.guard`, bounded by the §9.1 trajectory budget (default `stepCountIs(20)`); a gate stop surfaces as a tool error the loop feeds back (never a silent bypass). `launchConsole(...)` MUST return a `ConsoleHandle` whose `submit(input)` drives one streaming turn through the resolved agent via `runTurn` with that gated host, and MUST **degrade gracefully** with no resolved agent (a non-crashing `TurnResult { degraded: true }` carrying `NO_AGENT_NOTICE`; `SubmitOptions.throwWhenNoAgent` opts back into the historical throw; Principle 8). The remaining `TODO(M2)` is the interactive Ink input line + `prompt`-confirm dialog + the PTY→socket browser relay — the programmatic gated turn driver the keyboard loop wraps is real. This additively documents the shipped tool-execution + gated-turn seam (realized by `console/tool-host.ts` `ToolHost.guard`/`ToolHostOptions`/`previewEdit`, `console/turn-loop.ts` `gatedToolSet`/`runTurn`/`NO_AGENT_NOTICE`, `console/launch.ts` `launchConsole`/`SubmitOptions`).

- **FR-037 (additive — realized seams keep the creds-free/live split honest)**: The realized capabilities of FR-035/FR-036 MUST preserve the NFR-010 discipline — the deterministic, creds-free half is REAL and runs without prompting (catalog resolution + level-1 validation + idempotent SKILL.md write for `0 add`; the gated turn assembly + degrade-not-crash for the console), while every credentialed/infra half that is not yet wired (the node_modules package install, the skill-registry levels-2/3 fetch, the interactive Ink shell + browser relay) is **marked `TODO(M2)` and never silently faked** (§70.3; FR-035, FR-036, NFR-010). This additively documents that the now-real seams did not erode the honest split.

### Non-Functional Requirements & Constraints

- **NFR-001 (conventional names, adapted semantics — Principle 1 & 3):** The ops verbs MUST keep the conventional names and shapes, but their *semantics* MUST be adapted to Ever Zero's artifact model — the immutable artifact is the **rendered output** (`ever.output/`), never source; promote/rollback re-point an alias and never rebuild; the data repo stays code-free (§62 Table 33 caption).

- **NFR-002 (deterministic, scriptable ops — Principle 3):** Every operator verb run in CI MUST be deterministic and machine-readable: exit codes, `--json` output where Vercel offers it, no interactive prompt on the one-shot path (§70.3).

- **NFR-003 (provenance-rich logs — Principle 5):** `0 logs` / `0 inspect` MUST be strictly richer than `vercel logs`/`inspect`, carrying generation provenance (model / version / seed / cache-hit) — output MUST carry provenance, never present an ungrounded claim (§62, §15.2).

- **NFR-004 (one permission model — Principle 6 & 9):** Every console primitive — sub-agents, hooks, MCP prompts, plugin-contributed tools/commands — MUST be gated by the single permission model and the policy-before-execution gate; a primitive MAY widen what the console can *do* but MUST NOT widen what it may *bypass* (§40, §70.4, §58).

- **NFR-005 (hooks reuse the kernel bus — Principle 8):** Console hooks MUST be implemented over the existing UnJS-`hookable` kernel lifecycle bus (§31), not a parallel event system — the console's hook surface is a contribution to the kernel bus, keeping one extension mechanism (§70.2 "reuses existing kernel bus").

- **NFR-006 (declarative config + profiles — Principle 1):** Profiles and per-environment selection MUST be expressed as declarative `ever.yml` (+ named overlays), non-executable and Agent-editable — never an `ever.config.ts`; secrets MUST be referenced by name and resolved through a secrets provider, never inlined (§62, §33; Constitution Principle 1 & 9).

- **NFR-007 (memory as ordered, replayable intent — Principle 10):** `.ever/instructions.md` + the teaching journal MUST be Ever Zero's `CLAUDE.md`/`AGENTS.md` equivalent but **ordered and replayable** (`0 replay`), where the vendor CLIs keep only the latest state — so teaching is durable, portable, and reviewable (§38.1).

- **NFR-008 (Agent-as-handler boundary — Principle 2):** The teaching verbs (`0 init` / `0 memory` / `0 validate`) and console primitives MUST keep the model as the handler that interprets intent and edits the repo — `0 memory <edit>` is the explicit escape hatch to edit guidance directly, but the default path is *teach, the model edits* (§38.1; Constitution Principle 2).

- **NFR-009 (TypeScript-first, single binary — Principle 12):** All of this ships as part of the one `0` binary — a single oclif command tree (verbs) + Ink console — in `apps/cli`; the verb/console contract is authoritative and MUST NOT be forked by later language runtimes (§70.4, Appendix L; Constitution Principle 12).

- **NFR-010 (additive — creds-free / live split is honest):** Every ops verb MUST cleanly separate its **deterministic, no-infra half** (read the repo + `ever.yml` + the `ever.output/` render index and emit exactly what the verb WOULD do — routes, resolved target, per-env model, env refs by name, the existing render) from its **live half** (mint a token, upload bytes, re-point an alias on the hosted/self-host backend). The no-infra half MUST run identically for self-host or hosted (Principle 8) and MUST never prompt; the live half MUST be marked `TODO(infra)` where the credentialed backend is not yet wired, never silently faked (§70.3, §70.5; FR-013, FR-030). This documents the shipped planning/delegation discipline.

- **NFR-011 (additive — additive-only public surface; deprecate, never delete):** The hardening of this feature MUST be additive at the public-symbol level: new optional options/params/exports may be added and broadened defaults exposed, but no existing export, type member, or behavior may be removed or narrowed — a renamed export MUST keep its old name as a `@deprecated` alias with the identical value (e.g. `CODE_EXTENSIONS` → `DEFAULT_CODE_EXTENSIONS`), and a widened configurable set MUST only ever widen, never weaken, the default (Constitution: improve additively, never remove; FR-032).

- **CON-001 (packaging):** This feature is realized in `apps/cli` (the existing `0` binary and Ink console — `005-cli-verbs` / `006-cli-console`), extending the oclif verb tree with the ops verbs and the console with the new primitives. Deploy-target-specific behavior of `promote`/`rollback`/`logs`/`domains` lives behind the `DeployTarget` provider (`packages/plugins/deploy-*`), not in `apps/cli`; the console hook surface contributes to the `@ever-zero/kernel` bus. No vendor is baked into `apps/cli`.

- **CON-002 (relationship to existing features):** This is the **v2 delta** over `005-cli-verbs` (conventional verbs) and `006-cli-console` (the agentic console). It MUST NOT re-specify their base behavior — it adds the Vercel-parity ops verbs and the post-2024 console primitives. The policy gate is `016-policy-gate`; the self-improvement loop is `013-self-improvement`; the kernel bus is `001-plugin-kernel`; the deploy targets are `010-deploy-targets`. These are integration points, referenced, not re-specified.

### Key Entities

- **Ops verb** — a one-shot, scriptable `0` command in the deployment lifecycle (`env`, `link`, `pull`, `promote`, `rollback`, `logs`, `inspect`, `domains`, `alias`, `deploy`) that delegates to the resolved `DeployTarget` provider and acts on an immutable render or a declarative selection (§62 Table 33).

- **Immutable render (`ever.output/`)** — the Build-Output-API-analog artifact that `0 build` emits; the unit `0 deploy --prebuilt`, `0 promote`, and `0 rollback` act on. Never committed to the data repo; pinned by `(intent, data-version, seed)` (§62; Constitution Principle 3).

- **Environment** — one of production (live alias), preview (per-branch / per-PR immutable deployment at a unique URL), development (`0 dev`); scopes env vars and the resolved Agent/model (§62).

- **Permission mode** — one of `plan` (propose-only — diff + preview, apply nothing), `read-only`, `accept-edits` (auto-apply data edit + re-render), `prompt` (confirm each write), `bypass`. The `plan` mode is the fifth, added by this feature (§39, §70.2).

- **Specialist sub-agent** — a definition under `.ever/agents/` with its own context window and a scoped tool set, managed by `/agents` / `0 agents`, dispatchable as a background worker by a loop/workflow (§38.2, §70.2).

- **Console hook** — a handler bound to a lifecycle event (`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `PreCompact`) over the kernel bus; `PreToolUse` returns an `allow | deny | ask | defer` decision and may modify tool input before execution (§70.2, §58).

- **Named profile** — a named config overlay selected by `--profile <name>`, applied on top of `ever.yml`, with project (`.ever/`) and user (`~/.ever/`) scope (§70.1, §70.2).

- **MCP-prompt command** — a slash command `/mcp__<server>__<prompt>` dynamically discovered from a connected MCP server, surfaced in the console alongside built-in / Skill / plugin commands (§39.1, §64).

- **Checkpoint / rewind** — a durable-session point capturing the data-repo state + conversation, restorable together via `/rewind` (§39).

- **Teaching/memory verbs** — `0 init` (scaffold `.ever/instructions.md` + journal in place), `0 memory <edit>` (edit durable guidance directly), `0 validate` (read-only schema/consistency check). The named memory primitive (§38.1).

- **Teaching journal (`.ever/journal/`)** — the ordered, replayable record of teaching intents; Ever Zero's `CLAUDE.md`/`AGENTS.md` equivalent, but ordered and replayable rather than latest-state-only (§38.1).

- **Op plan (`OpPlan`)** *(additive)* — the deterministic, side-effect-free projection a creds-less ops verb emits: `{ phase, routes (PlannedRoute[]), target, model, env (refs by name), existingRender }`. Read from the data repo + `ever.yml` + the `ever.output/` render index by a cheap no-model scan; the reviewable half of `build`/`dev`/`deploy`/`link`/`pull` (FR-030, NFR-010; `ops/plan.ts`). `DeployOps.pullPlan` is the `0 pull` analog (binding + env refs in scope).

- **Slash registry guardrails** *(additive)* — the registry invariants the console enforces: built-ins are unshadowable/unremovable (`registerStrict` throws `BuiltinOverrideError`; `unregister` is a no-op for built-ins), `/help` renders a register-grouped read-only listing, and malformed `/name` input is rejected with guidance (never a free-text fallthrough) (FR-031; `slash-registry.ts`).

- **PreToolUse decision aggregation** *(additive)* — the most-restrictive-wins fold over multiple `PreToolUse` hook decisions (`deny > ask > defer > allow`), with the resolved `PreToolOutcome { decision, proceed, input, reason }` still subject to the one policy gate; a namespaced bus key is recoverable to its `HookEvent` (FR-033; `hooks/decision.ts`, `hooks/events.ts`).

- **Profile secret-leak guard** *(additive)* — the heuristic that rejects an inlined literal secret in a `--profile` overlay (a long, space-free token run that is not a by-name reference), exposed for independent overlay validation, keeping secrets-by-name honest (FR-034; `profiles/resolve.ts`).

- **Catalog `0 add` resolver** *(additive — implemented)* — the KIND dispatcher behind `0 add <name>`: a catalogued **Skill** (`isCatalogSkill`) installs as a fact into `.ever/skills/<name>/SKILL.md` via `installSkill` (real catalog-row resolution + level-1 `validateSkillManifest` + deterministic byte-stable front-matter + idempotent write through a `SkillFileSink`); otherwise a **plugin package** resolved catalog-first (`resolvePluginPackage` → `resolveCatalogPackage`, else `ever-plugin-<name>`) wired into `ever.yml` `plugins:`. `installSkill.bodyPending` flags that disclosure levels 2/3 are not yet registry-fetched; the node_modules install is the residual live half (FR-035; `commands/add.ts`, `package-name.ts`, `@ever-zero/catalog`).

- **Guarded tool execution + gated turn** *(additive — implemented)* — `ToolHost.guard()` is the single seam that gates AND executes a contributed/MCP/sub-agent tool: PreToolUse aggregation + the one gate, then `tool.invoke` with the hook-modified input, then a not-code assertion + a re-gate against the actually-produced edit; `ConsoleTool.previewEdit` lets the gate see the real target up front; `ToolHostOptions { gate?, enforceCapabilities? }` thread the widen-only code set and an opt-in least-privilege check. `gatedToolSet`/`runTurn` hand the agent the gated toolset under the §9.1 budget; `launchConsole(...).submit` drives a real gated turn that degrades-not-crashes with no agent (`TurnResult.degraded`, `NO_AGENT_NOTICE`, `SubmitOptions.throwWhenNoAgent`) (FR-036; `console/tool-host.ts`, `console/turn-loop.ts`, `console/launch.ts`).

## Out of Scope

- The **base** conventional verbs (`0 dev`, `0 build`, `0 deploy` core flow, `0 content`, `0 add`, `0 plugins`, `0 check`, `0 login`, `0 config`) and the **base** console (the streaming turn loop, the four original permission modes, the status footer, durable sessions, browser streaming) — those are `005-cli-verbs` and `006-cli-console`; this feature is the v2 delta over them.
- The **hosted-platform / billing surface** the open-source `0` CLI deliberately does NOT mirror: domain commerce (`buy`, `domains buy/price/check`), `blob`, `certs`, `dns`, `firewall`, `cache purge`, `metrics` / `traces` / `usage`, `rolling-release`, `microfrontends`, `webhooks`, `teams` / `project`, `git connect`. These belong to the managed `ever.co` host (§37) and are adopted as that platform matures, not day 0 (§62 "Out of scope").
- The **`DeployTarget` provider implementations** themselves (`deploy-node`, `deploy-vercel`, `deploy-cloudflare`) that promote/rollback/logs/domains delegate to — `010-deploy-targets`.
- The **policy-before-execution gate** that `PreToolUse` hooks route through — `016-policy-gate`; the **kernel lifecycle bus** the hooks reuse — `001-plugin-kernel`; the **self-improvement loop** that drives previews — `013-self-improvement`.
- The **Skill (SKILL.md) authoring format**, the `@ever-zero/proto-mcp` server internals, and the **constrained-decoding / render IR** — referenced as integration points, specified elsewhere.
- The **HOW**: oclif topic/command wiring, the Ink component tree, the hookable event registration mechanics, the profile-overlay merge implementation, the rewind checkpoint storage format — all deferred to the plan.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to a design-doc section (§38 / §38.1 / §38.2 / §39 / §39.1 / §62 / §70.1 / §70.2 / §70.4 / §70.5) or a research brief (03 / 04) or a constitution principle — no invented behavior.
- [ ] The Vercel ops-verb set is covered (`env`, `link`, `pull`, `promote`, `rollback`, `logs`, `inspect`, `domains`, `alias`) with the correct Vercel analogue per row.
- [ ] Promote/rollback are specified as **instant alias re-points against an immutable render, never a rebuild** (the load-bearing semantic twist).
- [ ] The three-environment model and per-environment Agent/model selection are required.
- [ ] All five console primitives are covered: `/plan` (5th mode), sub-agents (`.ever/agents/`), console hooks (kernel bus + policy gate), named profiles, `/mcp__<server>__<prompt>`, `/rewind`, and the teaching verbs `0 init` / `0 memory` / `0 validate`.
- [ ] Every console primitive is gated by the one permission model and keeps the data-not-code / page-not-patch invariant.
- [ ] The hosted-platform/billing surface is explicitly out of scope (parity claim kept honest).
- [ ] Scope is held to the v2 delta in `apps/cli`; base verbs/console, deploy-target impls, policy gate, kernel bus, and self-improvement loop are out of scope / integration points.
- [ ] No HOW (oclif wiring, Ink tree, hookable mechanics, overlay-merge code) appears in requirements; all implementation is deferred to the plan.
- [ ] Constitution Principles 1, 2, 3, 5, 6, 8, 9, 10 are explicitly honored where touched.
- [ ] All `[NEEDS CLARIFICATION]` items are listed below and are genuine gaps, not avoidable omissions.
- [ ] The additive hardening seams shipped in `apps/cli` are documented (FR-030 op plan, FR-031 slash-registry guardrails, FR-032 widen-only code-extension config, FR-033 PreToolUse decision aggregation, FR-034 profile secret-leak guard; NFR-010 creds-free/live split, NFR-011 additive-only public surface) — each traces to a concrete shipped symbol, and nothing was removed.
- [ ] The now-real seams confirmed in the alignment pass are documented (FR-035 catalog-driven `0 add` Skill install + catalog-first package resolution; FR-036 `ToolHost` executes the guarded tool + the real gated turn driver / graceful no-agent degrade; FR-037 the realized seams keep the creds-free/live split honest) — each marks IMPLEMENTED vs the named residual `TODO(M2)` live half (node_modules install, skill-registry levels 2/3, interactive Ink shell), traces to a concrete shipped symbol, and removes nothing.

## Clarifications

- [NEEDS CLARIFICATION: retention window for immutable `ever.output/` renders, and whether `0 rollback` further back than the previous render requires a tier/plan (Vercel gates this behind Pro).]
- [NEEDS CLARIFICATION: `0 pull` vs `0 env pull` — keep Vercel's two-command split or collapse to one `0 pull`, given the data-repo-is-facts model may not need a `.vercel/`-style local settings cache.]
- [NEEDS CLARIFICATION: named custom environments beyond the three (and a `0 target` verb) — in scope, or is three + per-PR previews deliberately the whole model?]
- [NEEDS CLARIFICATION: `0 redeploy` / `0 list` parity — is `redeploy` redundant given the promote/self-improvement loop, and do `0 logs`/dashboard already cover `list`?]
- [NEEDS CLARIFICATION: is `plan` a fifth permission *mode* or a transient state layered over the existing four — the CLIs treat plan as a mode/state, not a permission tier?]
- [NEEDS CLARIFICATION: is an Ever Zero specialist agent a separate model context or a scoped prompt over the same data repo, and does `.ever/agents/` need per-agent tool/permission scoping?]
- [NEEDS CLARIFICATION: which subset of the 12 hook events is in the MVP console (likely `PreToolUse`/`PostToolUse` + `SessionStart`) vs. deferred behind the kernel bus?]
- [NEEDS CLARIFICATION: does Ever Zero ship the `.ever/commands/` raw-prompt custom-command path at all, or make Skills (SKILL.md) the only custom-command unit, since both upstreams are retiring raw prompt files?]
- [NEEDS CLARIFICATION: relationship between `/rewind` (session + data-repo rollback) and `0 rollback` (production-alias rollback) — is `/rewind` purely local-session, or can it affect a deployed alias?]
